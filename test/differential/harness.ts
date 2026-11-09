import assert from "node:assert/strict";
import { createSimulationKernel, type KernelLaunch, type SimulationRunResult } from "../../src/kernel/index.ts";

/**
 * Differential harness (lane A3, pi-workflow-simulator#14, design #4 section 6).
 *
 * Both legs run the *same* `runWorkflowScript` through the same simulation
 * kernel; the only difference is where the external launch answers come from.
 * The reference leg is a programmable responder written as plain code, the
 * simulation leg is the static result table. Nothing here can call a model, a
 * subagent, a host command or the network.
 *
 * Why the drive callback: completion order must be identical in both legs, so
 * the test - not the fixture - decides when each launch settles. The drive runs
 * once per leg with that leg's control surface, which is the only way to compare
 * "b settled before a" without copying one implementation into the other.
 */
export interface Leg {
  readonly launch: KernelLaunch;
  /** Keys of the launches this leg received, in launch order. */
  launches(): readonly string[];
  /** Completes the launch addressed by `"key"` or `"key@occurrence"`. */
  settle(selector: string): void;
}

export interface DifferentialCase {
  readonly name: string;
  readonly script: string;
  readonly reference: Leg;
  readonly simulation: Leg;
  /** Test-controlled interleaving; identical work for both legs. */
  readonly drive?: (leg: Leg) => Promise<void>;
  /** Abort once a launch for this key settles (an observable event, not a wall clock). */
  readonly abortAfterSettle?: string;
  /**
   * The kernel watchdog budget, identical for both legs. Only the timeout case
   * sets it: a budget is part of the run's configuration, so a leg that ran under
   * a different one would no longer be "the same kernel, only another source".
   */
  readonly timeoutMs?: number;
}

/** One macrotask: enough for the kernel to record a settlement before the next action. */
export async function flush(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

/**
 * Waits for an observable condition. The budget is wall-clock, not a tick count:
 * the kernel runs the script in a worker thread, whose startup is far slower than
 * a few macrotasks, so a tick-count budget would time out on a healthy run. A
 * miss fails within ten seconds instead of hanging the whole suite.
 */
export async function until(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flush();
  }
  throw new Error(`differential harness waited 10s for ${label}`);
}

/**
 * The comparable projection of one run. Everything that could differ only
 * because a leg is slower is excluded by construction: the kernel numbers events
 * itself, so no wall-clock value is ever compared.
 */
export function projectRun(result: SimulationRunResult) {
  return {
    outcome: result.outcome,
    value: result.value,
    error: result.error ?? null,
    emits: result.emits,
    console: result.console,
    events: result.trace.map((event) => {
      switch (event.kind) {
        case "call.opened":
          return ["open", event.key, event.occurrence, event.params] as const;
        case "call.settled":
          return ["settle", event.key, event.occurrence, event.outcome] as const;
        case "call.reused":
          return ["reuse", event.key, event.occurrence] as const;
        case "emit":
          return ["emit", event.index, event.value] as const;
      }
    }),
    calls: result.calls.map((call) => [call.key, call.occurrence, call.openedAt, call.settledAt ?? null, call.outcome, call.reuses] as const),
    rawCalls: result.rawCalls.map((raw) => [raw.key, raw.reused, raw.refused === true, raw.launchCallId ?? null] as const),
    children: result.children.map((child) => [child.key, child.ok, child.output] as const),
    unsupported: result.unsupported,
  };
}

/** Settlement order as `key:outcome`, the evidence that completion order is real. */
export function settleOrder(result: SimulationRunResult): readonly string[] {
  return result.trace.flatMap((event) => (event.kind === "call.settled" ? [`${event.key}:${event.outcome}`] : []));
}

export async function runLeg(testCase: DifferentialCase, leg: Leg): Promise<SimulationRunResult> {
  const controller = new AbortController();
  let aborted = false;
  const key = testCase.abortAfterSettle;
  const kernel = createSimulationKernel({
    script: testCase.script,
    launch: leg.launch,
    signal: controller.signal,
    ...(testCase.timeoutMs === undefined ? {} : { timeoutMs: testCase.timeoutMs }),
    ...(key === undefined
      ? {}
      : {
          onTrace: (events: readonly { kind: string; key?: string }[]) => {
            if (aborted) return;
            if (!events.some((event) => event.kind === "call.settled" && event.key === key)) return;
            aborted = true;
            // One macrotask so the kernel finishes recording the settled child.
            setImmediate(() => controller.abort());
          },
        }),
  });
  const running = kernel.run();
  if (testCase.drive !== undefined) {
    try {
      await testCase.drive(leg);
    } catch (error) {
      // A drive failure must not leave an in-flight run behind: an unawaited
      // `run()` holding a gated launch is exactly the unresolved promise that
      // makes `node --test` wait forever. Abort first, then report the failure.
      controller.abort();
      await running.catch(() => undefined);
      throw error;
    }
  }
  return running;
}

export interface DifferentialResult {
  readonly reference: SimulationRunResult;
  readonly simulation: SimulationRunResult;
}

/** Runs both legs and requires the simulation leg to reproduce the reference leg exactly. */
export async function compareLegs(testCase: DifferentialCase): Promise<DifferentialResult> {
  const reference = await runLeg(testCase, testCase.reference);
  const simulation = await runLeg(testCase, testCase.simulation);
  assert.deepEqual(
    projectRun(simulation),
    projectRun(reference),
    `${testCase.name}: the result-table leg must reproduce every observable fact of the programmable leg`,
  );
  assert.deepEqual(simulation.unsupported, [], `${testCase.name}: neither leg touches an unmodelled capability`);
  return { reference, simulation };
}
