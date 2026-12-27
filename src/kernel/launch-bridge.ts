import type { LaunchChildResult, LaunchErrorShape, LaunchOutcome, LaunchRequest } from "../contracts/launch.ts";
import type { WorkflowScriptChildResult } from "../vendor/pi-subagents/index.ts";
import type { TraceProjector } from "./trace.ts";

/**
 * The simulator-side launch boundary: the same positional shape the kernel
 * calls, minus everything that could reach a real child.
 */
export type KernelLaunch = (request: LaunchRequest, signal: AbortSignal) => Promise<LaunchOutcome>;

/** The kernel's own admission flags for one launch (vendored `scripted-workflow.ts`). */
interface LaunchAdmission {
	/** Always true for a launch the kernel really issues; kept for signature parity. */
	readonly admitted: boolean;
	/** True for a `runs.all` item, so a refusal can use the kernel's own label vocabulary. */
	readonly batch: boolean;
}

/** What the kernel calls for every actual launch; one call = one occurrence. */
type KernelLaunchBridge = (
	key: string,
	params: Record<string, unknown>,
	signal: AbortSignal,
	admission?: LaunchAdmission,
) => Promise<WorkflowScriptChildResult>;

export interface LaunchBridge {
	readonly launch: KernelLaunchBridge;
	/** Actual launches performed; equals the number of `call-N` identities issued. */
	launchCount(): number;
}

export function toErrorShape(error: unknown): LaunchErrorShape {
	if (error instanceof Error) return { name: error.name, message: error.message };
	return { name: "Error", message: typeof error === "string" ? error : String(error) };
}

/**
 * Launch params the real host refuses *before* it spawns a child (pi-workflow-simulator#33
 * case 1). The shapes are deterministic and cost nothing to model, so an unmodelled one
 * would be a silent pass on a dispatch the real machine never accepts - exactly the
 * accident where nine green scenarios shipped a workflow that died in 0 s on
 * `input.task?.trim is not a function`.
 */
const LAUNCH_SHAPE_CODES = ["task-not-a-string", "task-empty", "agent-not-a-string", "cwd-not-a-string"] as const;
type LaunchShapeCode = (typeof LAUNCH_SHAPE_CODES)[number];

/** The field a refusal names, in the host's own vocabulary. */
type LaunchShapeField = "task" | "agent" | "cwd";

/** What the script handed over, described the way the host would say it. */
function describeLaunchValue(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	if (typeof value === "string") return value === "" ? "empty string" : "whitespace-only string";
	return typeof value;
}

/**
 * A dispatch the host would have refused. It carries the classification as data
 * (`code` + `field` + `observed`) and repeats it in the message as a stable
 * `[launch-shape:<code>]` token, because the kernel turns the throw into a child
 * failure and only the message survives that boundary - into the report and into the
 * script's own catch.
 */
class LaunchShapeError extends Error {
	readonly code: LaunchShapeCode;
	readonly field: LaunchShapeField;
	readonly observed: string;

	constructor(input: { readonly code: LaunchShapeCode; readonly field: LaunchShapeField; readonly observed: string; readonly label: string }) {
		super(`${input.label} refused before dispatch: ${input.field} must be a non-empty string, saw ${input.observed} [launch-shape:${input.code}]`);
		this.name = "LaunchShapeError";
		this.code = input.code;
		this.field = input.field;
		this.observed = input.observed;
	}
}

/**
 * Asserts the dispatch params the host validates, at the seam the host validates them:
 * the last step before a child is created. `task` is required; `agent` / `cwd` are
 * optional but must be non-empty strings when present (`resume` launches carry no agent).
 *
 * Not modelled here, on purpose: the shape of an agent's *declared* output binding, and
 * any host-side param the vendored kernel already validates (`worktree`, `baseRef`,
 * `gate`, ...). A refused key is never used, so nothing downstream sees a half-valid call.
 */
function assertLaunchShape(params: Readonly<Record<string, unknown>>, label: string): void {
	const task = params["task"];
	if (typeof task !== "string") {
		throw new LaunchShapeError({ code: "task-not-a-string", field: "task", observed: describeLaunchValue(task), label });
	}
	if (task.trim() === "") {
		throw new LaunchShapeError({ code: "task-empty", field: "task", observed: describeLaunchValue(task), label });
	}
	for (const field of ["agent", "cwd"] as const) {
		const value = params[field];
		if (value === undefined) continue;
		if (typeof value !== "string" || value.trim() === "") {
			throw new LaunchShapeError({ code: `${field}-not-a-string`, field, observed: describeLaunchValue(value), label });
		}
	}
}

/**
 * Host-return modelling (pi-workflow-simulator#33 case 2).
 *
 * `host` models what the real host does for an agent whose result is saved to a file:
 * one line is appended to the returned string. `off` reproduces the pre-#33 simulator
 * that never appended it, which is how a scenario can show the false green on demand
 * instead of asserting that the gap is gone.
 */
export type HarnessTrailerMode = "host" | "off";

/** The literal tail the host writes after the size/lines summary. */
const TRAILER_HINT = "Read this file if needed.";

/** Size and line figures the host derives from the file it just saved - never a clock, never IO. */
function trailerFigures(body: string): { readonly kb: string; readonly lines: number } {
	return { kb: (new TextEncoder().encode(body).length / 1024).toFixed(1), lines: body.split("\n").length };
}

/** The exact line the host appends after saving an output-bound agent's result. */
function appendHarnessTrailer(output: string, outputPath: string): string {
	const figures = trailerFigures(output);
	return `${output}\n\nOutput saved to: ${outputPath} (${figures.kb} KB, ${figures.lines} lines). ${TRAILER_HINT}`;
}

/** A trailing host trailer, with its self-describing figures captured for verification. */
const TRAILER_PATTERN = /(?:\r?\n){2}Output saved to: (.+) \((\d+\.\d) KB, (\d+) lines\)\. Read this file if needed\.$/u;

/**
 * Removes exactly the trailer this host appends, and nothing else.
 *
 * The discriminator is the trailer's own content: the host derived its size/line
 * figures from the body it appended to, so a suffix whose figures do not describe the
 * remaining body was written by the user, not by the host, and is returned untouched.
 * That is what keeps a machine block criterion independent of "is this the last thing
 * in the string?" without ever editing prose the script wrote itself.
 *
 * Both halves are internal to this bridge (pi-workflow-simulator#95, kernel wave): the
 * only production consumer is {@link withHarnessTrailer}, which appends once and asks
 * this function whether a verified tail is already there. The behaviour is measured
 * through the kernel's returned launch result, which is what a scenario sees.
 */
function stripHarnessTrailer(output: string): string {
	const match = TRAILER_PATTERN.exec(output);
	if (match === null) return output;
	const body = output.slice(0, match.index);
	const figures = trailerFigures(body);
	if (figures.kb !== match[2] || figures.lines !== Number(match[3])) return output;
	return body;
}

/**
 * The host's return post-processing for one launch: an output-bound agent's result has
 * been saved to `params.output`, so the host appends the trailer. The host appends it
 * once, so a body that already ends with a verified trailer (a scenario that spelled it
 * out by hand) is left alone instead of gaining a second one.
 */
function withHarnessTrailer(result: LaunchChildResult, params: Readonly<Record<string, unknown>>, mode: HarnessTrailerMode): LaunchChildResult {
	if (mode === "off") return result;
	const binding = params["output"];
	if (typeof binding !== "string" || binding.trim() === "") return result;
	if (stripHarnessTrailer(result.output) !== result.output) return result;
	return { ...result, output: appendHarnessTrailer(result.output, binding) };
}

/**
 * The kernel's child result, built only from the projection the adapter may return.
 *
 * Identity is the kernel's (it owns `key`), and so is the *absence* convention: a child
 * that reported no reference keeps no reference, and one that reported no produced file
 * reports an empty list. The two reference fields are carried through untouched, because
 * a workflow's report-binding criterion compares them with the path it bound - a boundary
 * that drops them makes that comparison unfalsifiable (pi-workflow-simulator#66 B1).
 */
function toKernelResult(key: string, result: LaunchChildResult): WorkflowScriptChildResult {
	return {
		key,
		ok: result.ok,
		output: result.output,
		artifactPaths: result.artifactPaths === undefined ? [] : [...result.artifactPaths],
		...(result.outputReference === undefined ? {} : { outputReference: result.outputReference }),
		// Absence stays absence: the host's structured result is carried as-is, and a
		// child that reported none gets no key at all (pi-workflow-simulator#109).
		...(result.structuredOutput === undefined ? {} : { structuredOutput: result.structuredOutput }),
		...(result.error === undefined ? {} : { error: result.error }),
		...(result.state === undefined ? {} : { state: result.state }),
		...(result.runId === undefined ? {} : { runId: result.runId }),
		...(result.reused === undefined ? {} : { reused: result.reused }),
	};
}

export interface LaunchBridgeOptions {
	/** Default `host`: the real host's trailer is part of the return contract (#33). */
	readonly harnessTrailer?: HarnessTrailerMode;
}

/**
 * Bridges the vendored kernel's injected launch to the scenario adapter.
 *
 * Responsibilities, all of them identity bookkeeping and the two deterministic host
 * contracts (dispatch shape, return trailer):
 * - a fresh `callId` per actual launch and a 1-based `occurrence` per key
 *   (design #4 section 2: the result table matches actual Fake Launches);
 * - opening and settling as separate, individually sequenced trace events;
 * - `pending` stays pending. The kernel resolves `runs.run` only when the
 *   adapter settles, so a pending outcome is returned as a promise that never
 *   settles instead of being coerced into success or failure.
 */
export function createLaunchBridge(adapter: KernelLaunch, projector: TraceProjector, options: LaunchBridgeOptions = {}): LaunchBridge {
	const occurrences = new Map<string, number>();
	const trailerMode = options.harnessTrailer ?? "host";
	let issued = 0;

	const launch: KernelLaunchBridge = async (key, params, signal, admission) => {
		// The shape gate runs before any identity is issued: a refused call consumes no
		// occurrence, opens no trace call and never reaches the adapter, so nothing in the
		// report can mistake it for an actual launch.
		const label = admission?.batch === true ? `runs.all item '${key}'` : `runs.run('${key}')`;
		try {
			assertLaunchShape(params, label);
		} catch (error) {
			if (error instanceof LaunchShapeError) projector.refusePendingLaunch(key);
			throw error;
		}

		const occurrence = (occurrences.get(key) ?? 0) + 1;
		occurrences.set(key, occurrence);
		issued += 1;
		const callId = `call-${issued}`;
		const request: LaunchRequest = { callId, key, params, occurrence, reused: false };
		projector.open({ callId, key, occurrence, params });

		let outcome: LaunchOutcome;
		try {
			outcome = await adapter(request, signal);
		} catch (error) {
			// A throwing adapter is a launch-side fault: keep the real shape and let
			// the kernel convert it (`throw` semantics, design #4 section 4).
			projector.settle(callId, { status: "rejected", error: toErrorShape(error) });
			throw error;
		}

		switch (outcome.status) {
			case "fulfilled": {
				const result = withHarnessTrailer(outcome.result, params, trailerMode);
				projector.settle(callId, { status: "fulfilled", result, ...(outcome.fault ? { fault: outcome.fault } : {}) });
				return toKernelResult(key, result);
			}
			case "rejected":
				projector.settle(callId, { status: "rejected", error: outcome.error, ...(outcome.fault ? { fault: outcome.fault } : {}) });
				throw Object.assign(new Error(outcome.error.message), { name: outcome.error.name });
			case "pending":
				// Recorded as opened and never settled: the scenario has not scheduled it.
				return new Promise<WorkflowScriptChildResult>(() => {});
			default:
				throw new TypeError(`launch adapter returned an unknown outcome: ${JSON.stringify(outcome)}`);
		}
	};

	return { launch, launchCount: () => issued };
}
