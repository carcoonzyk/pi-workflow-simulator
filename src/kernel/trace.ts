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
	/** How many later raw calls the kernel served from this launch. */
	reuses: number;
}

/**
 * Event projection. Every event carries its own monotonically increasing `seq`;
 * opening and settling are separate events, so they can never share a number.
 */
export type SimulationTraceEvent =
	| {
			readonly seq: number;
			readonly kind: "call.opened";
			readonly callId: string;
			readonly key: string;
			readonly occurrence: number;
			readonly params: Readonly<Record<string, unknown>>;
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
	| { readonly seq: number; readonly kind: "call.reused"; readonly callId: string; readonly key: string; readonly occurrence: number }
	| { readonly seq: number; readonly kind: "emit"; readonly index: number; readonly value: unknown };

export type TraceSubscriber = (events: readonly SimulationTraceEvent[]) => void;

/**
 * Single source of truth for the trace: it assigns sequence numbers, owns the
 * per-call records and is the only thing that appends events. Consumers read
 * snapshots, so a later event can never mutate a projection they already hold.
 */
export class TraceProjector {
	private readonly events: SimulationTraceEvent[] = [];
	private readonly records = new Map<string, TraceCallRecord>();
	private readonly order: string[] = [];
	private readonly reuseByKey = new Map<string, number>();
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
			return { ...record };
		});
	}

	open(input: { callId: string; key: string; occurrence: number; params: Readonly<Record<string, unknown>> }): void {
		if (this.records.has(input.callId)) throw new Error(`duplicate callId ${input.callId} in the trace projector`);
		const seq = this.nextSeq();
		const record: TraceCallRecord = {
			callId: input.callId,
			key: input.key,
			occurrence: input.occurrence,
			params: input.params,
			openedAt: seq,
			outcome: "pending",
			reuses: 0,
		};
		this.records.set(input.callId, record);
		this.order.push(input.callId);
		this.events.push({ seq, kind: "call.opened", callId: input.callId, key: input.key, occurrence: input.occurrence, params: input.params });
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
	 * new launch happened, and the recorded occurrence must not advance.
	 */
	reuse(key: string): void {
		const callId = this.lastCallIdFor(key);
		const record = this.requireRecord(callId);
		const seq = this.nextSeq();
		record.reuses += 1;
		this.reuseByKey.set(key, (this.reuseByKey.get(key) ?? 0) + 1);
		this.events.push({ seq, kind: "call.reused", callId, key: record.key, occurrence: record.occurrence });
		this.publish();
	}

	reuses(key: string): number {
		return this.reuseByKey.get(key) ?? 0;
	}

	emit(index: number, value: unknown): void {
		const seq = this.nextSeq();
		this.events.push({ seq, kind: "emit", index, value });
		this.publish();
	}

	private lastCallIdFor(key: string): string {
		for (let index = this.order.length - 1; index >= 0; index -= 1) {
			const callId = this.order[index];
			if (callId === undefined) continue;
			if (this.records.get(callId)?.key === key) return callId;
		}
		throw new Error(`cannot reuse key ${key}: no launch was recorded for it`);
	}

	private requireRecord(callId: string): TraceCallRecord {
		const record = this.records.get(callId);
		if (!record) throw new Error(`unknown callId ${callId} in the trace projector`);
		return record;
	}
}

/** Pending calls are exactly the launches whose record never settled. */
export function pendingCalls(calls: readonly TraceCallRecord[]): readonly TraceCallRecord[] {
	return calls.filter((call) => call.outcome === "pending");
}
