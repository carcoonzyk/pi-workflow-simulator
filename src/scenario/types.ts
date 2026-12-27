import type { CallProjection, CheckRecord, ScenarioResultView } from "../contracts/scenario.ts";
import type { ExecutionOutcome, SimulationVerdict } from "../contracts/verdict.ts";
import type { TraceRawCallRecord } from "../kernel/trace.ts";

/**
 * Fault codes the runner can name (lane B0, pi-workflow-simulator#21).
 *
 * Every code is a *runner* fact, not a scenario assertion: design #6 section 2
 * puts control contradictions, scheduling failures and runner faults in
 * SIMULATION_ERROR, which is why they are collected as data with a stable code
 * instead of being thrown as prose. A report reader can therefore tell "the
 * table asked for a launch the script never made" (unconsumed-entry) apart from
 * "the script launched something the table never described" (unknown-call).
 *
 * The list is the module's own (pi-workflow-simulator#95, scenario-helper wave): the
 * closed vocabulary is reachable from outside as the `ScenarioFaultCode` type, which is
 * what a caller can branch on, and the census test pins it with an exhaustive record
 * rather than by reading this array back.
 */
const SCENARIO_FAULT_CODES = [
  "invalid-entry",
  "duplicate-entry",
  "control-target-missing",
  "control-duplicate-target",
  "unknown-call",
  "duplicate-match",
  "unconsumed-entry",
  "unaccounted-pending",
  "control-unfired",
  "watchdog",
] as const;
export type ScenarioFaultCode = (typeof SCENARIO_FAULT_CODES)[number];

/** One runner-side defect, with the code a caller can branch on. */
export interface ScenarioFault {
  readonly code: ScenarioFaultCode;
  readonly message: string;
}

/**
 * One applied control step (design #4 section 3). `at` is the kernel's own
 * monotonic event number that triggered it - never wall-clock time, so a report
 * can be compared across machines.
 */
export interface ScenarioControlRecord {
  readonly index: number;
  readonly kind: "resolve" | "timeout" | "stop";
  /**
   * `key@occurrence` selectors the step acted on. A `resolve` step names the one
   * launch it settled; a run-level `timeout`/`stop` step names every launch that
   * was still unsettled when it fired (the pending work it abandons). Never empty:
   * a run-level step that fires with nothing pending is a contradiction and ends as
   * the `control-target-missing` runner fault instead of producing a record.
   */
  readonly targets: readonly string[];
  readonly at: number;
}

/** Execution boundary facts, kept apart from the verdict (design #4 section 4). */
export interface ScenarioExecution {
  readonly outcome: ExecutionOutcome;
  /** Kernel failure kind (`child`, `script`, `timeout`, ...), null when none. */
  readonly failureKind: string | null;
  /** True when the run ended with settled and pending launches mixed together. */
  readonly partial: boolean;
}

/** Reproduction comparison, always computed last (design #6 section 2). */
export interface ScenarioExpectation {
  readonly matched: boolean;
  readonly expectedVerdict: SimulationVerdict;
  readonly failedChecks: readonly string[];
}

/**
 * The observable evidence a scenario's checks may read (design #6 section 1).
 *
 * `calls` is the A0 `CallProjection`; `rawCalls` is the kernel ledger that links
 * each raw `runs.run` to the actual launch that answered it and marks the ones
 * the kernel served from a fingerprint-equal earlier launch (design #4 section 2).
 */
export interface ScenarioEvidence {
  readonly result: ScenarioResultView;
  readonly calls: readonly CallProjection[];
  readonly rawCalls: readonly TraceRawCallRecord[];
  readonly controls: readonly ScenarioControlRecord[];
}

/** Everything a run knows before the kernel's own result is attached. */
export interface ScenarioRunBase {
  readonly scenario: { readonly path: string; readonly contractVersion: 1 };
  readonly target: { readonly path: string; readonly sha256: string };
  readonly execution: ScenarioExecution;
  readonly verdict: SimulationVerdict;
  readonly checks: readonly CheckRecord[];
  readonly expectation: ScenarioExpectation;
  readonly faults: readonly ScenarioFault[];
}
