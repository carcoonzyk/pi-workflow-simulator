import type { CallProjection, ScenarioResultView } from "../contracts/scenario.ts";
import type { ExecutionOutcome } from "../contracts/verdict.ts";
import type { SimulationRunResult, TraceCallRecord } from "../kernel/index.ts";

/**
 * The public projection (design #6 section 1, pi-workflow-simulator#21 item 4).
 *
 * Every value here is already a kernel fact: the projection renames nothing and
 * computes nothing about order. A pending call keeps `settledAt: null` and no
 * `result`, so it can never be read as a success or a failure; a rejected call
 * carries the real thrown shape in `result`, which is where design #6 puts it.
 */
export function projectCalls(calls: readonly TraceCallRecord[]): readonly CallProjection[] {
  return calls.map((call) => ({
    callId: call.callId,
    key: call.key,
    occurrence: call.occurrence,
    params: call.params,
    openedAt: call.openedAt,
    settledAt: call.settledAt ?? null,
    outcome: call.outcome,
    ...(call.outcome === "pending"
      ? {}
      : { result: call.outcome === "fulfilled" ? call.result : call.error }),
    ...(call.fault === undefined ? {} : { fault: call.fault }),
  }));
}

/**
 * What the target exposed to the scenario, kept apart from any verdict.
 *
 * The value and the error are carried whatever the outcome is: a script that
 * swallowed a refusal is `unsupported` *and* returned a value (design #4 section
 * 1), and a scenario must be able to assert on that return without the verdict
 * having erased it.
 */
export function projectResultView(run: SimulationRunResult, outcome: ExecutionOutcome = run.outcome): ScenarioResultView {
  return {
    outcome,
    ...(run.value === undefined ? {} : { value: run.value }),
    ...(run.error === undefined
      ? {}
      : { error: { name: run.error.name, message: run.error.message } }),
  };
}

/** True when settled and pending launches coexist: the run stopped mid-flight. */
export function partialEvidence(calls: readonly TraceCallRecord[]): boolean {
  return calls.some((call) => call.outcome === "pending") && calls.some((call) => call.outcome !== "pending");
}
