import type { LaunchChildResult, LaunchOutcome, LaunchRequest } from "../../src/contracts/launch.ts";
import type { KernelLaunch } from "../../src/kernel/launch-bridge.ts";

/**
 * Programmable launch fixture.
 *
 * This is the *only* place a simulator run gets external results from. It records
 * exactly what the kernel asked for (key, params, occurrence, callId) and answers
 * from the responder, so a test can prove which calls happened, in which order,
 * and how many of them were real launches. Nothing here can reach a child.
 */
export interface ProgrammableLaunch {
	readonly launch: KernelLaunch;
	/** Every launch invocation, in call order. */
	readonly requests: readonly LaunchRequest[];
	/** Launch invocations, including pending ones that never settled. */
	readonly count: number;
	keys(): readonly string[];
}

export type LaunchResponder = (request: LaunchRequest) => LaunchOutcome | Promise<LaunchOutcome>;

export function programmableLaunch(responder: LaunchResponder): ProgrammableLaunch {
	const requests: LaunchRequest[] = [];
	const launch: KernelLaunch = async (request) => {
		requests.push(request);
		return responder(request);
	};
	return {
		launch,
		get requests() {
			return requests;
		},
		get count() {
			return requests.length;
		},
		keys() {
			return requests.map((request) => request.key);
		},
	};
}

/**
 * Fulfilled child result; `ok: false` is a *completed* sub-run that failed its
 * work. The adapter projection has no `key`: the kernel owns child identity and
 * adds it back from the launch it issued.
 */
export function childResult(ok: boolean, output: string): LaunchChildResult {
	return { ok, output, ...(ok ? {} : { error: output }) };
}

export interface Deferred<T> {
	readonly promise: Promise<T>;
	resolve(value: T): void;
	reject(error: unknown): void;
}

export function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}
