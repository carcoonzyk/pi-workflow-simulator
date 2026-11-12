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
import { createLaunchBridge, toErrorShape, type HarnessTrailerMode, type KernelLaunch } from "./launch-bridge.ts";
import { TraceProjector, type SimulationTraceEvent, type TraceCallRecord, type TraceRawCallRecord } from "./trace.ts";

/** Console entry shape is the kernel's own; the simulator does not re-declare it. */
export type SimulationConsoleEntry = WorkflowScriptResult["console"][number];

export type KernelStatus = NonNullable<RunWorkflowScriptOptions["status"]>;

export interface SimulationKernelOptions {
	/** Workflow script body, executed verbatim (never rewritten, never pre-processed). */
	readonly script: string;
	/**
	 * Host-return modelling (pi-workflow-simulator#33 case 2). `host` (the default) appends
	 * the `Output saved to:` line the real host writes for an output-bound agent; `off`
	 * reproduces the pre-#33 simulator so a scenario can demonstrate the false green.
	 */
	readonly harnessTrailer?: HarnessTrailerMode;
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
	 * Every raw `runs.run` / `runs.all` call the kernel admitted or the simulator
	 * refused, in kernel order, each naming the launch that answered it (design #4
	 * section 2). A call that never reached a launch carries no `launchCallId`; the
	 * ones the simulator refused before launching are marked `refused`.
	 */
	readonly rawCalls: readonly TraceRawCallRecord[];
	/** Children that settled before the run ended (a pending launch is not a child). */
	readonly children: readonly WorkflowScriptChildResult[];
	readonly unsupported: readonly UnsupportedCapability[];
}

export interface SimulationKernel {
	run(): Promise<SimulationRunResult>;
}

/** The one call shape the kernel hands to `admit`: a fresh raw call and its params. */
interface AdmittedRawCall {
	readonly key: string;
	readonly params: Record<string, unknown>;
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
			const bridge = createLaunchBridge(
				launch,
				projector,
				options.harnessTrailer === undefined ? {} : { harnessTrailer: options.harnessTrailer },
			);

			let seenTrace = 0;
			const onTrace = (entries: WorkflowScriptTraceEntry[]): void => {
				for (let index = seenTrace; index < entries.length; index += 1) {
					const entry = entries[index];
					if (entry === undefined) continue;
					if (entry.operation === "run") {
						// Only reuse is traced: a fresh raw call is recorded in `admit`, which is
						// the one place that also carries its params (design #4 section 2).
						if (entry.state === "reused") projector.reuse(entry.key);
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

			/**
			 * Declared boundary (review W-6): these stubs refuse *capability use*, and the
			 * kernel traces the attempt before they run, so a caught call still ends
			 * UNSUPPORTED. What the ledger deliberately does not carry is a call whose own
			 * params the kernel rejects first - `runs.host("ci", { kind: "bogus" })` or
			 * `runs.steer("a", "   ")` - because the kernel throws its validation error
			 * before tracing and never reaches a surface. That is faithful reproduction,
			 * not a false green: the real runtime raises the identical error for the same
			 * script, and no host surface was ever obtained. Design #4 section 1 requires
			 * unmodelled capabilities to stay UNSUPPORTED; it does not turn every
			 * kernel-side argument error into one.
			 */
			const refuseHost = (key: string, _params: WorkflowHostCommandParams): Promise<WorkflowHostCommandResult> =>
				Promise.reject(refuse("runs.host", `runs.host('${key}')`, UNMODELLED_SURFACE_REASONS.host));
			const refuseSteer = (key: string, _message: string, _steerOptions: WorkflowSteerOptions): Promise<WorkflowSteerResult> =>
				Promise.reject(refuse("runs.steer", `runs.steer('${key}')`, UNMODELLED_SURFACE_REASONS.steer));
			const refuseStatus: KernelStatus = (keyOrRunId) =>
				Promise.reject(refuse("runs.status", `runs.status('${keyOrRunId}')`, UNMODELLED_SURFACE_REASONS.status));
			/**
			 * Admission hook: the kernel calls it once per batch of fresh raw calls,
			 * before any launch. It has two jobs.
			 *
			 * 1. The raw-call ledger's fact. This is the only callback that carries the
			 *    params the kernel admitted, so `rawCalls` can name what each call asked
			 *    for instead of reconstructing it (review P2-2).
			 * 2. Fail-closed refusal of the keyed workflow receipt, which needs the real
			 *    run store. #13 section 3 forbids passing `resolveResume`: with a resolver
			 *    present the kernel rewrites `params.resume` through `.trim()`, so the
			 *    "verbatim" promise of #4 section 5 would be false for a retained run id.
			 *    Refusing here keeps both promises and still stops the launch.
			 */
			const admit = (calls: readonly AdmittedRawCall[]): void => {
				let refusal: UnsupportedCapabilityError | undefined;
				for (const call of calls) {
					if (call.params.resume === undefined || typeof call.params.resume === "string") continue;
					const capability = unsupportedCapability("runs.run.resume", `runs.run('${call.key}').resume`, UNMODELLED_SURFACE_REASONS.resume);
					projector.rawRefused(call.key, call.params);
					ledger.record(capability);
					refusal ??= new UnsupportedCapabilityError(capability);
				}
				// Nothing in a refused batch is recorded as a fresh launch: the kernel never
				// reached one, and the ledger must not claim otherwise.
				if (refusal !== undefined) throw refusal;
				for (const call of calls) projector.rawLaunch(call.key, call.params);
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
				admit,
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
 *
 * The watchdog is the one *runner* fault the kernel can report as a failure: it
 * fires when the simulator waits on its own deadlock, which design #4 section 3
 * assigns to simulation-error ("真实 watchdog 只防模拟器自身卡死；触发是
 * SIMULATION_ERROR，不能冒充场景 timeout"). `errorKind: "timeout"` is produced only
 * by `options.timeoutMs` (vendored scripted-workflow.ts:2346-2350), never by a
 * child, so no scenario-visible failure is reclassified here.
 */
function resolveOutcome(error: unknown, touchedUnsupported: boolean): ExecutionOutcome {
	if (error === undefined) return touchedUnsupported ? "unsupported" : "completed";
	if (!(error instanceof WorkflowScriptError)) return "simulation-error";
	if (error.errorKind === "timeout") return "simulation-error";
	return touchedUnsupported ? "unsupported" : "rejected";
}

function toRunError(error: unknown): SimulationRunError {
	const shape = toErrorShape(error);
	const kind = error instanceof WorkflowScriptError ? error.errorKind : undefined;
	return kind === undefined ? shape : { ...shape, kind };
}
