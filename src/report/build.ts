/**
 * `report.json` assembly (lane B2, pi-workflow-simulator#20 item 1; design #7
 * section 3).
 *
 * `ReportV1` is A0's frozen contract; this module is the only place that fills it,
 * so a report reader never has to know how the runner happened to name things.
 * Four identities stay separate by construction (design #7 section 3):
 *
 * - `reportSchemaVersion` — the format of this file;
 * - `scenario.contractVersion` — the authoring contract the scenario was written
 *   against;
 * - `runtime.name`/`version` — this simulator;
 * - `runtime.compatibilitySource` — the vendored upstream baseline the validator
 *   and kernel were copied from.
 *
 * The build validates what it built. A contract violation is a simulator defect,
 * not a scenario result: writing it out and letting a reader discover it would be
 * the same class of false green this project exists to prevent.
 */
import type { PreflightResult } from "../contracts/preflight.ts";
import type { ReportArtifacts, ReportCall, ReportRuntime, ReportV1 } from "../contracts/report.ts";
import type { CallProjection, CheckRecord } from "../contracts/scenario.ts";
import type { SimulationVerdict } from "../contracts/verdict.ts";
import type { TraceRawCallRecord } from "../kernel/trace.ts";
import type { ScenarioControlRecord, ScenarioExecution, ScenarioExpectation } from "../scenario/types.ts";
import { validateReportV1 } from "../contracts/report.ts";

/**
 * This simulator's own identity (not the upstream baseline). The version is pinned
 * by a test against `package.json`, which stays the fact source.
 */
export const RUNTIME_IDENTITY = { name: "pi-workflow-simulator", version: "0.1.0" } as const;

/** A report that cannot be built is a report failure, never a verdict. */
export class ReportContractError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`the assembled report does not satisfy ReportV1: ${problems.join("; ")}`);
    this.name = "ReportContractError";
    this.problems = problems;
  }
}

/** Everything the report needs, straight from one runner result. */
export interface ReportInput {
  readonly scenario: ReportV1["scenario"];
  readonly target: ReportV1["target"];
  readonly preflight: PreflightResult;
  readonly calls: readonly CallProjection[];
  readonly rawCalls: readonly TraceRawCallRecord[];
  readonly controls: readonly ScenarioControlRecord[];
  readonly checks: readonly CheckRecord[];
  readonly execution: ScenarioExecution;
  readonly verdict: SimulationVerdict;
  readonly expectation: ScenarioExpectation;
  readonly artifacts: ReportArtifacts;
}

export function reportRuntime(preflight: PreflightResult): ReportRuntime {
  return {
    name: RUNTIME_IDENTITY.name,
    version: RUNTIME_IDENTITY.version,
    compatibilitySource: preflight.compatibilitySource,
  };
}

/**
 * One call record.
 *
 * `reused` is *derived* from the raw-call ledger instead of stored on the launch:
 * the kernel may answer a later `runs.run` from a fingerprint-equal earlier
 * launch, and the raw ledger is the only record of that (design #4 section 2). A
 * launch that answered two raw calls is therefore `reused: true` while its own
 * `occurrence` stays 1.
 */
function reportCall(call: CallProjection, reused: boolean): ReportCall {
  return {
    callId: call.callId,
    key: call.key,
    occurrence: call.occurrence,
    params: call.params,
    openedAt: call.openedAt,
    settledAt: call.settledAt,
    outcome: call.outcome,
    reused,
    // A pending launch has no result, whatever a caller may have left on the
    // projection: reporting one would turn "still running" into "answered".
    ...(call.outcome !== "pending" && Object.hasOwn(call, "result") ? { result: call.result } : {}),
    ...(call.fault === undefined ? {} : { fault: call.fault }),
  };
}

function reusedCallIds(rawCalls: readonly TraceRawCallRecord[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const raw of rawCalls) {
    if (raw.reused && raw.launchCallId !== undefined) ids.add(raw.launchCallId);
  }
  return ids;
}

export function buildReportV1(input: ReportInput): ReportV1 {
  const reused = reusedCallIds(input.rawCalls);
  const report: ReportV1 = {
    reportSchemaVersion: 1,
    scenario: input.scenario,
    target: input.target,
    runtime: reportRuntime(input.preflight),
    preflight: input.preflight,
    calls: input.calls.map((call) => reportCall(call, reused.has(call.callId))),
    controls: input.controls.map((control) => ({
      index: control.index,
      kind: control.kind,
      targets: control.targets,
      at: control.at,
    })),
    checks: input.checks.map((check) => ({
      name: check.name,
      status: check.status,
      ...(check.message === undefined ? {} : { message: check.message }),
    })),
    execution: {
      outcome: input.execution.outcome,
      failureKind: input.execution.failureKind,
      partial: input.execution.partial,
    },
    verdict: input.verdict,
    expectation: {
      matched: input.expectation.matched,
      expectedVerdict: input.expectation.expectedVerdict,
      failedChecks: input.expectation.failedChecks,
    },
    artifacts: input.artifacts,
  };
  const validation = validateReportV1(report);
  if (!validation.valid) throw new ReportContractError(validation.problems.map((problem) => `${problem.path}: ${problem.message}`));
  return report;
}
