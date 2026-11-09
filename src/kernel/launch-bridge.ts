import type { LaunchChildResult, LaunchErrorShape, LaunchOutcome, LaunchRequest } from "../contracts/launch.ts";
import type { WorkflowScriptChildResult } from "../vendor/pi-subagents/index.ts";
import type { TraceProjector } from "./trace.ts";

/**
 * The simulator-side launch boundary: the same positional shape the kernel
 * calls, minus everything that could reach a real child.
 */
export type KernelLaunch = (request: LaunchRequest, signal: AbortSignal) => Promise<LaunchOutcome>;

/** What the kernel calls for every actual launch; one call = one occurrence. */
export type KernelLaunchBridge = (key: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<WorkflowScriptChildResult>;

export interface LaunchBridge {
	readonly launch: KernelLaunchBridge;
	/** Actual launches performed; equals the number of `call-N` identities issued. */
	launchCount(): number;
}

export function toErrorShape(error: unknown): LaunchErrorShape {
	if (error instanceof Error) return { name: error.name, message: error.message };
	return { name: "Error", message: typeof error === "string" ? error : String(error) };
}

/** The kernel's child result, built only from the projection the adapter may return. */
function toKernelResult(key: string, result: LaunchChildResult): WorkflowScriptChildResult {
	return {
		key,
		ok: result.ok,
		output: result.output,
		artifactPaths: [],
		...(result.error === undefined ? {} : { error: result.error }),
		...(result.state === undefined ? {} : { state: result.state }),
		...(result.runId === undefined ? {} : { runId: result.runId }),
		...(result.reused === undefined ? {} : { reused: result.reused }),
	};
}

/**
 * Bridges the vendored kernel's injected launch to the scenario adapter.
 *
 * Responsibilities, all of them identity bookkeeping:
 * - a fresh `callId` per actual launch and a 1-based `occurrence` per key
 *   (design #4 section 2: the result table matches actual Fake Launches);
 * - opening and settling as separate, individually sequenced trace events;
 * - `pending` stays pending. The kernel resolves `runs.run` only when the
 *   adapter settles, so a pending outcome is returned as a promise that never
 *   settles instead of being coerced into success or failure.
 */
export function createLaunchBridge(adapter: KernelLaunch, projector: TraceProjector): LaunchBridge {
	const occurrences = new Map<string, number>();
	let issued = 0;

	const launch: KernelLaunchBridge = async (key, params, signal) => {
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
			case "fulfilled":
				projector.settle(callId, { status: "fulfilled", result: outcome.result, ...(outcome.fault ? { fault: outcome.fault } : {}) });
				return toKernelResult(key, outcome.result);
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
