import type { LaunchChildResult, LaunchErrorShape, LaunchFault } from "../contracts/launch.ts";

/**
 * Settlement state of one actual launch. `pending` is a first-class outcome: a
 * call that never settled must not be read as success or failure
 * (pi-workflow-simulator#4 section 3, #6 section 1).
 */
export type TraceCallOutcome = "fulfilled" | "rejected" | "pending";

/** One *actual* launch observed at the kernel boundary. */
export interface TraceCallRecord {
	/** Kernel-side call identity; correlates the raw call, the launch and reuse. */
	readonly callId: string;
	readonly key: string;
	/** 1-based occurrence of this actual launch for `key`. */
	readonly occurrence: number;
	readonly params: Readonly<Record<string, unknown>>;
	/** Sequence number of the `call.opened` event. */
	readonly openedAt: number;
	outcome: TraceCallOutcome;
	/** Sequence number of the `call.settled` event; absent while pending. */
	settledAt?: number;
	result?: LaunchChildResult;
	error?: LaunchErrorShape;
	fault?: LaunchFault;
	/** How many later raw calls the kernel served from this launch (projected from the raw ledger). */
	readonly reuses: number;
}

/**
 * One *raw* call the kernel accepted, i.e. one `runs.run` / `runs.all` entry in
 * the script. Design #4 section 2 keeps three things apart - the raw call, the
 * actual launch and the kernel's fingerprint reuse - and requires them to stay
 * linked. This record is that link: a raw call names the launch that answered it
 * (or nothing when the run ended before the kernel launched), so a report reader
 * never has to reconstruct the relation from `1 + reuses` and event order.
 */
export interface TraceRawCallRecord {
	/** Sequential identity in kernel trace order: `raw-1`, `raw-2`, ... */
	readonly callId: string;
	readonly key: string;
	/** True when the kernel answered this raw call from an earlier fingerprint-equal launch. */
	readonly reused: boolean;
	/** The launch that served this raw call; absent when the kernel never reached one. */
	readonly launchCallId?: string;
	/** Occurrence of that launch, repeated here so the two sides agree by construction. */
	readonly occurrence?: number;
	/**
	 * The params the kernel handed over at admission, untouched. A fresh call carries
	 * them from `admit`, a refused call from the same point; a *reused* call has none,
	 * because the kernel answers it without handing the params to the simulator - its
	 * params are the fingerprint-equal ones on the launch it names in `launchCallId`.
	 */
	readonly params?: Readonly<Record<string, unknown>>;
	/** True when the simulator refused the call before any launch could happen. */
	readonly refused?: boolean;
}

/** Internal bookkeeping: `reuses` is projected from the raw ledger, never stored. */
type MutableCallRecord = Omit<TraceCallRecord, "reuses">;

/**
 * Event projection. Every event carries its own monotonically increasing `seq`;
 * opening and settling are separate events, so they can never share a number.
 * `rawCallId` carries the raw-call identity onto the launch events, so the trace
 * and the raw ledger tell the same story in both directions.
 */
export type SimulationTraceEvent =
	| {
			readonly seq: number;
			readonly kind: "call.opened";
			readonly callId: string;
			readonly key: string;
			readonly occurrence: number;
			readonly params: Readonly<Record<string, unknown>>;
			readonly rawCallId?: string;
	  }
	| {
			readonly seq: number;
			readonly kind: "call.settled";
			readonly callId: string;
			readonly key: string;
			readonly occurrence: number;
			readonly outcome: "fulfilled" | "rejected";
			readonly fault?: LaunchFault;
	  }
	| { readonly seq: number; readonly kind: "call.reused"; readonly callId: string; readonly key: string; readonly occurrence: number; readonly rawCallId: string }
	| { readonly seq: number; readonly kind: "emit"; readonly index: number; readonly value: unknown };

export type TraceSubscriber = (events: readonly SimulationTraceEvent[]) => void;

/**
 * Single source of truth for the trace: it assigns sequence numbers, owns the
 * per-call records and the raw-call ledger, and is the only thing that appends
 * events. Consumers read snapshots, so a later event can never mutate a
 * projection they already hold.
 */
export class TraceProjector {
	private readonly events: SimulationTraceEvent[] = [];
	private readonly records = new Map<string, MutableCallRecord>();
	private readonly order: string[] = [];
	private readonly rawRecords: TraceRawCallRecord[] = [];
	private readonly unboundRawCalls = new Map<string, string[]>();
	private rawSequence = 0;
	private sequence = 0;
	private readonly subscriber: TraceSubscriber | undefined;

	constructor(subscriber?: TraceSubscriber) {
		this.subscriber = subscriber;
	}

	/** Allocates the next sequence number; the only sequence source. */
	private nextSeq(): number {
		this.sequence += 1;
		return this.sequence;
	}

	private publish(): void {
		this.subscriber?.(this.snapshot());
	}

	snapshot(): readonly SimulationTraceEvent[] {
		return this.events.map((event) => ({ ...event }));
	}

	/** Records actual launches in open order. */
	calls(): readonly TraceCallRecord[] {
		return this.order.map((callId) => {
			const record = this.records.get(callId);
			if (!record) throw new Error(`trace projector lost the record for ${callId}`);
			return { ...record, reuses: this.reusesFor(callId) };
		});
	}

	/** Every raw call the kernel traced, in kernel order. */
	rawCalls(): readonly TraceRawCallRecord[] {
		return this.rawRecords.map((record) => ({ ...record }));
	}

	/**
	 * A raw call the kernel admitted and will answer with a launch. The launch is
	 * bound in `open`, because admission always precedes the launch. The params are
	 * the ones the kernel handed over, so the ledger answers "what did the script ask
	 * for" without going through the launch record.
	 */
	rawLaunch(key: string, params: Readonly<Record<string, unknown>>): void {
		this.rawSequence += 1;
		const callId = `raw-${this.rawSequence}`;
		this.rawRecords.push({ callId, key, reused: false, params });
		this.unboundRawCalls.set(key, [...(this.unboundRawCalls.get(key) ?? []), callId]);
	}

	/**
	 * A raw call the simulator refused before any launch could happen (a keyed
	 * workflow receipt resume today). It is still a call the script made, so the
	 * report keeps it - marked `refused` and bound to no launch.
	 */
	rawRefused(key: string, params: Readonly<Record<string, unknown>>): void {
		this.rawSequence += 1;
		this.rawRecords.push({ callId: `raw-${this.rawSequence}`, key, reused: false, refused: true, params });
	}

	/** The simulator refused an admitted raw call (the launch-shape gate): keep the attempt,
	 *  mark it `refused`. A no-op when the key has no unbound call, so a retried key never
	 *  gets its fresh call marked by the earlier refusal. */
	refusePendingLaunch(key: string): void {
		const pending = this.unboundRawCalls.get(key);
		const callId = pending?.[0];
		if (pending === undefined || callId === undefined) return;
		this.unboundRawCalls.set(key, pending.slice(1));
		const index = this.rawRecords.findIndex((record) => record.callId === callId);
		const existing = this.rawRecords[index];
		if (existing === undefined) throw new Error(`unknown raw call ${callId} in the trace projector`);
		this.rawRecords[index] = { ...existing, refused: true };
	}

	open(input: { callId: string; key: string; occurrence: number; params: Readonly<Record<string, unknown>> }): void {
		if (this.records.has(input.callId)) throw new Error(`duplicate callId ${input.callId} in the trace projector`);
		const seq = this.nextSeq();
		const rawCallId = this.takeUnboundRawCall(input.key);
		if (rawCallId !== undefined) this.bindRawCall(rawCallId, input.callId, input.occurrence);
		const record: MutableCallRecord = {
			callId: input.callId,
			key: input.key,
			occurrence: input.occurrence,
			params: input.params,
			openedAt: seq,
			outcome: "pending",
		};
		this.records.set(input.callId, record);
		this.order.push(input.callId);
		this.events.push({
			seq,
			kind: "call.opened",
			callId: input.callId,
			key: input.key,
			occurrence: input.occurrence,
			params: input.params,
			...(rawCallId === undefined ? {} : { rawCallId }),
		});
		this.publish();
	}

	settle(
		callId: string,
		settlement:
			| { readonly status: "fulfilled"; readonly result: LaunchChildResult; readonly fault?: LaunchFault }
			| { readonly status: "rejected"; readonly error: LaunchErrorShape; readonly fault?: LaunchFault },
	): void {
		const record = this.requireRecord(callId);
		if (record.outcome !== "pending") throw new Error(`call ${callId} settled twice`);
		const seq = this.nextSeq();
		record.outcome = settlement.status;
		record.settledAt = seq;
		if (settlement.status === "fulfilled") record.result = settlement.result;
		else record.error = settlement.error;
		if (settlement.fault) record.fault = settlement.fault;
		this.events.push({
			seq,
			kind: "call.settled",
			callId,
			key: record.key,
			occurrence: record.occurrence,
			outcome: settlement.status,
			...(settlement.fault ? { fault: settlement.fault } : {}),
		});
		this.publish();
	}

	/**
	 * A later raw call was served from an earlier fingerprint-equal launch: no
	 * new launch happened, and the recorded occurrence must not advance. The raw
	 * call is a first-class record, so `reuses` is a projection of this ledger
	 * rather than a counter that has to be kept in step.
	 */
	reuse(key: string): void {
		const callId = this.lastCallIdFor(key);
		const record = this.requireRecord(callId);
		const seq = this.nextSeq();
		this.rawSequence += 1;
		const rawCallId = `raw-${this.rawSequence}`;
		this.rawRecords.push({ callId: rawCallId, key, reused: true });
		this.bindRawCall(rawCallId, callId, record.occurrence);
		this.events.push({ seq, kind: "call.reused", callId, key: record.key, occurrence: record.occurrence, rawCallId });
		this.publish();
	}

	/** Raw calls the kernel served from the launch with this key. */
	reuses(key: string): number {
		return this.rawRecords.filter((record) => record.reused && record.key === key).length;
	}

	emit(index: number, value: unknown): void {
		const seq = this.nextSeq();
		this.events.push({ seq, kind: "emit", index, value });
		this.publish();
	}

	/** Launch-side reuse count: the raw ledger is the fact, this is a projection of it. */
	private reusesFor(launchCallId: string): number {
		return this.rawRecords.filter((record) => record.reused && record.launchCallId === launchCallId).length;
	}

	private takeUnboundRawCall(key: string): string | undefined {
		const pending = this.unboundRawCalls.get(key);
		if (pending === undefined || pending.length === 0) return undefined;
		const [callId, ...rest] = pending;
		this.unboundRawCalls.set(key, rest);
		return callId;
	}

	private bindRawCall(rawCallId: string, launchCallId: string, occurrence: number): void {
		const index = this.rawRecords.findIndex((record) => record.callId === rawCallId);
		const existing = this.rawRecords[index];
		if (index < 0 || existing === undefined) throw new Error(`unknown raw call ${rawCallId} in the trace projector`);
		this.rawRecords[index] = { ...existing, launchCallId, occurrence };
	}

	private lastCallIdFor(key: string): string {
		for (let index = this.order.length - 1; index >= 0; index -= 1) {
			const callId = this.order[index];
			if (callId === undefined) continue;
			if (this.records.get(callId)?.key === key) return callId;
		}
		throw new Error(`cannot reuse key ${key}: no launch was recorded for it`);
	}

	private requireRecord(callId: string): MutableCallRecord {
		const record = this.records.get(callId);
		if (!record) throw new Error(`unknown callId ${callId} in the trace projector`);
		return record;
	}
}

/** Pending calls are exactly the launches whose record never settled. */
export function pendingCalls(calls: readonly TraceCallRecord[]): readonly TraceCallRecord[] {
	return calls.filter((call) => call.outcome === "pending");
}
