import type { ExecutionOutcome, UnsupportedCapability } from "../contracts/verdict.ts";
import { runWorkflowScript, WorkflowScriptError } from "../vendor/pi-subagents/index.ts";
import type {
	RunWorkflowScriptOptions,
	WorkflowHostCommandParams,
	WorkflowHostCommandResult,
	WorkflowLanePlan,
	WorkflowScriptChildResult,
	WorkflowScriptFailureKind,
	WorkflowScriptResult,
	WorkflowScriptTraceEntry,
	WorkflowSteerOptions,
	WorkflowSteerResult,
} from "../vendor/pi-subagents/index.ts";
import {
	CapabilityLedger,
	UNMODELLED_SURFACE_REASONS,
	UnsupportedCapabilityError,
	scanUnmodelledAsyncCapabilities,
	tracedHostSurfaceCapability,
	unsupportedCapability,
} from "./capabilities.ts";
import { createLaunchBridge, toErrorShape, type KernelLaunch } from "./launch-bridge.ts";
import { TraceProjector, type SimulationTraceEvent, type TraceCallRecord, type TraceRawCallRecord } from "./trace.ts";

/** Console entry shape is the kernel's own; the simulator does not re-declare it. */
export type SimulationConsoleEntry = WorkflowScriptResult["console"][number];

export type KernelStatus = NonNullable<RunWorkflowScriptOptions["status"]>;

export interface SimulationKernelOptions {
	/** Workflow script body, executed verbatim (never rewritten, never pre-processed). */
	readonly script: string;
	/** Normalized workflow args exposed as the sandbox `args` global. */
	readonly args?: Readonly<Record<string, unknown>>;
	/** The only executable capability the simulator injects. Required. */
	readonly launch: KernelLaunch;
	/**
	 * `runs.status` is the one host capability that may be modelled later; when it
	 * is omitted (the v0.1 default) touching `runs.status` is UNSUPPORTED.
	 */
	readonly status?: KernelStatus;
	/** External abort; forwarded to the kernel's own abort path. */
	readonly signal?: AbortSignal;
	/** Kernel watchdog. A trigger is a kernel timeout, reported as a rejected run. */
	readonly timeoutMs?: number;
	readonly globalConcurrencyLimit?: number;
	readonly onTrace?: (events: readonly SimulationTraceEvent[]) => void;
	readonly onEmit?: (emits: readonly unknown[]) => void;
}

export interface SimulationRunError {
	readonly name: string;
	readonly message: string;
	/** Kernel failure kind (`child`, `timeout`, `return-serialization`, ...). */
	readonly kind?: WorkflowScriptFailureKind;
}

export interface SimulationRunResult {
	/** Execution boundary only; the verdict is a scenario decision (design #4 section 4). */
	readonly outcome: ExecutionOutcome;
	/** Completed value; `undefined` becomes `null` on the kernel boundary, so it is always JSON. */
	readonly value: unknown;
	readonly error?: SimulationRunError;
	readonly emits: readonly unknown[];
	readonly console: readonly SimulationConsoleEntry[];
	readonly trace: readonly SimulationTraceEvent[];
	/** Every actual launch, in open order, with its settlement state. */
	readonly calls: readonly TraceCallRecord[];
	/**
	 * Every raw `runs.run` / `runs.all` call the kernel accepted, in kernel order,
	 * each naming the launch that answered it (design #4 section 2). A raw call
	 * whose run ended before the kernel launched has no `launchCallId`.
	 */
	readonly rawCalls: readonly TraceRawCallRecord[];
	/** Children that settled before the run ended (a pending launch is not a child). */
	readonly children: readonly WorkflowScriptChildResult[];
	readonly unsupported: readonly UnsupportedCapability[];
}

export interface SimulationKernel {
	run(): Promise<SimulationRunResult>;
}

/**
 * Creates a simulation kernel: the vendored `runWorkflowScript` plus exactly one
 * injected capability (launch) and refusal stubs for everything else.
 *
 * Why refusal stubs instead of simply omitting the options (#13): the kernel
 * rejects an absent `runs.host` / `state` with a plain error that a workflow
 * script can catch, which would turn an unmodelled capability into a silent
 * PASS. The stubs record the touch in a sticky ledger first and refuse second,
 * so the outcome is UNSUPPORTED even when the script swallows the error. They
 * hold no real implementation: every one of them only rejects.
 */
export function createSimulationKernel(options: SimulationKernelOptions): SimulationKernel {
	if (typeof options.script !== "string") throw new TypeError("createSimulationKernel requires the workflow script text");
	if (typeof options.launch !== "function") {
		throw new TypeError("createSimulationKernel requires an injected launch adapter; the simulator never dispatches a real child");
	}

	const ledger = new CapabilityLedger();
	const { launch, script } = options;

	/**
	 * A refusal that does *not* record: the touch is already in the kernel trace.
	 * Recording both here and in `onTrace` would give the same fact two sources
	 * that can drift apart, and the trace is the one that also sees the attempts
	 * the kernel rejects before any stub runs.
	 */
	const refuse = (feature: string, operation: string, reason: string): UnsupportedCapabilityError =>
		new UnsupportedCapabilityError(unsupportedCapability(feature, operation, reason));

	return {
		async run(): Promise<SimulationRunResult> {
			for (const capability of scanUnmodelledAsyncCapabilities(script)) ledger.record(capability);

			const projector = new TraceProjector(options.onTrace);
			const bridge = createLaunchBridge(launch, projector);

			let seenTrace = 0;
			const onTrace = (entries: WorkflowScriptTraceEntry[]): void => {
				for (let index = seenTrace; index < entries.length; index += 1) {
					const entry = entries[index];
					if (entry === undefined) continue;
					if (entry.operation === "run") {
						// Every accepted raw call is a ledger entry; the first one for a key is
						// answered by the launch the kernel is about to start, the rest are
						// served from that launch (design #4 section 2).
						if (entry.state === "reused") projector.reuse(entry.key);
						else if (entry.state === "started" && entry.phase !== "auto-resume") projector.rawLaunch(entry.key);
						continue;
					}
					// host/steer/status are traced before the kernel validates or calls the
					// stub, so the trace is what proves the touch (review W-1: a steer before
					// any launch is refused by the kernel and never reaches the stub).
					if (entry.state === "started") {
						const capability = tracedHostSurfaceCapability(entry.operation, entry.key);
						if (capability !== undefined) ledger.record(capability);
					}
				}
				seenTrace = entries.length;
			};

			let seenEmits = 0;
			const onEmit = (emits: unknown[]): void => {
				for (let index = seenEmits; index < emits.length; index += 1) projector.emit(index, emits[index]);
				seenEmits = emits.length;
				options.onEmit?.([...emits]);
			};

			const onLanePlan = (lanes: WorkflowLanePlan[]): void => {
				if (lanes.length === 0) return;
				ledger.record(unsupportedCapability("runs.lanes", "runs.lanes", UNMODELLED_SURFACE_REASONS.lanes));
			};

			const refuseHost = (key: string, _params: WorkflowHostCommandParams): Promise<WorkflowHostCommandResult> =>
				Promise.reject(refuse("runs.host", `runs.host('${key}')`, UNMODELLED_SURFACE_REASONS.host));
			const refuseSteer = (key: string, _message: string, _steerOptions: WorkflowSteerOptions): Promise<WorkflowSteerResult> =>
				Promise.reject(refuse("runs.steer", `runs.steer('${key}')`, UNMODELLED_SURFACE_REASONS.steer));
			const refuseStatus: KernelStatus = (keyOrRunId) =>
				Promise.reject(refuse("runs.status", `runs.status('${keyOrRunId}')`, UNMODELLED_SURFACE_REASONS.status));
			/**
			 * Retained run ids stay supported: design #4 section 5 asks the simulator to
			 * pass `params.resume` through and observe what the launch received. A string
			 * resume is exactly that - the kernel forwards it verbatim when a resolver
			 * echoes it, and no run store is consulted. Only the keyed receipt object
			 * (a lookup in the real run store) is unmodelled, so only that is refused.
			 */
			type ResumeReference = Parameters<NonNullable<RunWorkflowScriptOptions["resolveResume"]>>[0];
			const resolveResume = (reference: ResumeReference): string => {
				if (typeof reference === "string") return reference;
				throw ledger.refuse(unsupportedCapability("runs.run.resume", "resolveResume", UNMODELLED_SURFACE_REASONS.resume));
			};
			const refusingState: NonNullable<RunWorkflowScriptOptions["state"]> = {
				get: (key) => Promise.reject(ledger.refuse(unsupportedCapability("mission.state", `state.get('${key}')`, UNMODELLED_SURFACE_REASONS.state))),
				set: (key) => Promise.reject(ledger.refuse(unsupportedCapability("mission.state", `state.set('${key}')`, UNMODELLED_SURFACE_REASONS.state))),
			};

			const kernelOptions: RunWorkflowScriptOptions = {
				script,
				launch: bridge.launch,
				status: options.status ?? refuseStatus,
				host: refuseHost,
				steer: refuseSteer,
				state: refusingState,
				resolveResume,
				onTrace,
				onEmit,
				onLanePlan,
				...(options.args === undefined ? {} : { args: options.args }),
				...(options.signal === undefined ? {} : { signal: options.signal }),
				...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
				...(options.globalConcurrencyLimit === undefined ? {} : { globalConcurrencyLimit: options.globalConcurrencyLimit }),
			};

			const settled = (result: WorkflowScriptResult | undefined, partial: Omit<WorkflowScriptResult, "value">, error?: unknown): SimulationRunResult => {
				const unsupported = ledger.capabilities();
				const outcome = resolveOutcome(error, unsupported.length > 0);
				const body = result ?? partial;
				return {
					outcome,
					value: result === undefined ? undefined : result.value,
					...(error === undefined ? {} : { error: toRunError(error) }),
					emits: [...body.emits],
					console: [...body.console],
					trace: projector.snapshot(),
					calls: projector.calls(),
					rawCalls: projector.rawCalls(),
					children: [...body.children],
					unsupported,
				};
			};

			try {
				const result = await runWorkflowScript(kernelOptions);
				return settled(result, result);
			} catch (error) {
				const partial = error instanceof WorkflowScriptError ? error.partial : { emits: [], console: [], trace: [], children: [] };
				return settled(undefined, partial, error);
			}
		},
	};
}

/**
 * Precedence from design #6 section 2: a runner fault outranks every run result,
 * and an unmodelled capability outranks a rejection the script caused while using
 * it. A rejected target is never automatically a violation - that is the
 * scenario's decision, not this boundary's.
 */
function resolveOutcome(error: unknown, touchedUnsupported: boolean): ExecutionOutcome {
	if (error === undefined) return touchedUnsupported ? "unsupported" : "completed";
	if (!(error instanceof WorkflowScriptError)) return "simulation-error";
	return touchedUnsupported ? "unsupported" : "rejected";
}

function toRunError(error: unknown): SimulationRunError {
	const shape = toErrorShape(error);
	const kind = error instanceof WorkflowScriptError ? error.errorKind : undefined;
	return kind === undefined ? shape : { ...shape, kind };
}
