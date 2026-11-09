import type { CompatibilitySource, PreflightResult } from "./preflight.ts";
import type { CheckRecord, ScenarioTarget } from "./scenario.ts";
import type { ExecutionOutcome, SimulationVerdict } from "./verdict.ts";
import type { LaunchFault } from "./launch.ts";

/**
 * `report.json` contract (pi-workflow-simulator#7 sections 3-4) plus its pure
 * validator. The implementation lives in `report-validation.ts` to keep every
 * authored file inside the project size budget; the import surface stays here.
 */
export { validateReportV1 } from "./report-validation.ts";

/** Machine source of truth format version; independent from the scenario contract. */
export const REPORT_SCHEMA_VERSION = 1;

export interface ReportRuntime {
  readonly name: string;
  readonly version: string;
  readonly compatibilitySource: CompatibilitySource;
}

export interface ReportScenarioIdentity {
  readonly path: string;
  readonly contractVersion: 1;
}

/** One observed actual launch, addressed by `{ key, occurrence }`. */
export interface ReportCall {
  readonly callId: string;
  readonly key: string;
  readonly occurrence: number;
  readonly params: Readonly<Record<string, unknown>>;
  readonly openedAt: number;
  readonly settledAt: number | null;
  readonly outcome: "fulfilled" | "rejected" | "pending";
  readonly result?: unknown;
  readonly fault?: LaunchFault;
  readonly reused: boolean;
}

/** One applied control step; `at` is the monotonic event number that triggered it. */
export interface ReportControl {
  readonly index: number;
  readonly kind: "resolve" | "timeout" | "stop";
  /**
   * `key@occurrence` selectors the step was applied to, and never empty.
   *
   * `resolve`: the one launch the step settled. `timeout`/`stop`: the launches that
   * were still unsettled when the step fired (the pending work it abandoned), per
   * `launch-engine.ts`; a run-level step with nothing pending is refused as a
   * runner fault rather than published as an empty-target control record.
   */
  readonly targets: readonly string[];
  readonly at: number;
}

export interface ReportExecution {
  readonly outcome: ExecutionOutcome;
  /** Kernel failure kind (timeout, abort, ...), null when not applicable. */
  readonly failureKind: string | null;
  /** True when the run stopped with settled and pending work mixed together. */
  readonly partial: boolean;
}

/** Reproduction comparison, always computed after the verdict and never merged into it. */
export interface ReportExpectation {
  readonly matched: boolean;
  readonly expectedVerdict: SimulationVerdict;
  readonly failedChecks: readonly string[];
}

export interface ReportArtifacts {
  readonly reportPath: string;
  readonly tracePath: string;
  readonly summaryPath: string;
}

/**
 * `report.json` carries three identities separately (schema version, scenario
 * contract version, runtime compatibility source) so "this report format" can
 * never be confused with "the upstream baseline" (pi-workflow-simulator#7).
 */
export interface ReportV1 {
  readonly reportSchemaVersion: 1;
  readonly scenario: ReportScenarioIdentity;
  readonly target: ScenarioTarget;
  readonly runtime: ReportRuntime;
  readonly preflight: PreflightResult;
  readonly calls: readonly ReportCall[];
  readonly controls: readonly ReportControl[];
  readonly checks: readonly CheckRecord[];
  readonly execution: ReportExecution;
  readonly verdict: SimulationVerdict;
  readonly expectation: ReportExpectation;
  readonly artifacts: ReportArtifacts;
}
