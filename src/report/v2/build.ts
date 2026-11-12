/**
 * ReportV2 assembly (identity #42 sections 3-4; lane A4, ticket #53).
 *
 * The builder's job is not to copy fields: it is to refuse to publish evidence
 * whose identity halves disagree. Every check below compares two values that were
 * produced by *different* stages - the loader's identity, the document's own meta,
 * the realpath-derived profile, the preflight, and the composed artifact layout -
 * so a bug in one stage cannot be laundered through another:
 *
 * - `identity.reference` must be the reference the document's `meta` carries
 *   (a document cannot claim a logical identity its own meta does not state);
 * - `identity.sourceKind` must be what `deriveScenarioProfile` says about
 *   `identity.path` (the profile is derived, never self-reported);
 * - `preflight.scenario.path` must be the same realpath, and the preflight target
 *   must be the target that was simulated;
 * - the layout's five segments must be exactly the identity's five facts;
 * - every check the run judged must have an authored `ID@version`, and no authored
 *   check may vanish from the run.
 *
 * Anything else - including a ReportV2 that fails its own validator - is exit 4
 * downstream (`report-failed`), never a verdict.
 */
import type { PreflightResult } from "../../contracts/preflight.ts";
import type { ReportArtifacts } from "../../contracts/report.ts";
import { PREDICATE_REGISTRY } from "../../predicates/index.ts";
import { deriveScenarioProfile } from "../../scenario/json/profile.ts";
import { scenarioReference } from "../../scenario/json/identity.ts";
import { validateReportV2 } from "./validate.ts";
import { scenarioRefSlug, type ReportLayoutV2 } from "./layout.ts";
import type { ReportCheckV2, ReportInputV2, ReportV2 } from "./types.ts";

/** This simulator's own identity; the version is pinned to package.json by a test. */
export const RUNTIME_IDENTITY_V2 = { name: "pi-workflow-simulator", version: "0.1.0" } as const;

/** A report that cannot be built is a report failure, never a verdict. */
export class ReportContractErrorV2 extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`the assembled report does not satisfy ReportV2: ${problems.join("; ")}`);
    this.name = "ReportContractErrorV2";
    this.problems = problems;
  }
}

/** Runtime identity: this simulator plus the assertion implementation it judged with. */
export function reportRuntimeV2(preflight: PreflightResult) {
  return {
    name: RUNTIME_IDENTITY_V2.name,
    version: RUNTIME_IDENTITY_V2.version,
    compatibilitySource: preflight.compatibilitySource,
    predicateRegistryDigest: PREDICATE_REGISTRY.digest(),
  };
}

/** `checks[].predicate`: the authored ID@version for every judged check, or a named refusal. */
function reportChecks(input: ReportInputV2, problems: string[]): readonly ReportCheckV2[] {
  const authored = new Map<string, string>();
  for (const identity of input.checkIdentities) {
    if (authored.has(identity.name)) problems.push(`checkIdentities: '${identity.name}' is authored twice`);
    else authored.set(identity.name, identity.predicate);
  }
  const judged = new Set<string>();
  const checks = input.checks.map((check) => {
    judged.add(check.name);
    const predicate = authored.get(check.name);
    if (predicate === undefined) {
      problems.push(`checks.name: the run judged '${check.name}', but no authored check carries that name`);
      return { name: check.name, predicate: "unregistered@0" as ReportCheckV2["predicate"], status: check.status };
    }
    return {
      name: check.name,
      predicate: predicate as ReportCheckV2["predicate"],
      status: check.status,
      ...(check.message === undefined ? {} : { message: check.message }),
    };
  });
  for (const name of authored.keys()) {
    if (!judged.has(name)) problems.push(`checks.name: authored check '${name}' never produced a record`);
  }
  return checks;
}

/** The layout's five segments, compared with the identity they claim to encode. */
function checkLayout(layout: ReportLayoutV2, input: ReportInputV2, problems: string[]): void {
  const expectedSlug = scenarioRefSlug(input.identity.reference);
  if (layout.refSlug !== expectedSlug) problems.push(`layout.refSlug: '${layout.refSlug}' does not name reference '${input.identity.reference}' (expected '${expectedSlug}')`);
  if (layout.scenarioSha256 !== input.identity.sha256) problems.push(`layout.scenarioSha256: '${layout.scenarioSha256}' is not the scenario sha '${input.identity.sha256}'`);
  if (layout.targetSha256 !== input.target.sha256) problems.push(`layout.targetSha256: '${layout.targetSha256}' is not the target sha '${input.target.sha256}'`);
  if (layout.sourceKind !== input.identity.sourceKind) problems.push(`layout.sourceKind: '${layout.sourceKind}' is not the identity's '${input.identity.sourceKind}'`);
}

/** The identity facts the builder can cross-check without re-reading anything. */
function checkIdentity(input: ReportInputV2, problems: string[]): void {
  if (input.identity.contractVersion !== 2) problems.push(`scenario.contractVersion: must be 2, got ${String(input.identity.contractVersion)}`);
  const fromMeta = scenarioReference(input.document.meta);
  if (input.identity.reference !== fromMeta) {
    problems.push(`scenario.reference: '${input.identity.reference}' is not the reference the document's meta carries ('${fromMeta}')`);
  }
  const profile = deriveScenarioProfile(input.identity.path);
  if (!profile.ok) problems.push(`scenario.sourceKind: the profile of '${input.identity.path}' cannot be derived, so '${input.identity.sourceKind}' is unproven`);
  else if (profile.sourceKind !== input.identity.sourceKind) {
    problems.push(`scenario.sourceKind: '${input.identity.sourceKind}' is not the profile '${profile.sourceKind}' that ${input.identity.path} derives`);
  }
  if (input.preflight.scenario.path !== input.identity.path) {
    problems.push(`preflight.scenario.path: '${input.preflight.scenario.path}' is not the identity path '${input.identity.path}'`);
  }
  if (input.preflight.target.path !== input.target.path) {
    problems.push(`preflight.target.path: '${input.preflight.target.path}' is not the simulated target '${input.target.path}'`);
  }
  if (input.preflight.target.sha256 !== input.target.sha256) {
    problems.push(`preflight.target.sha256: '${input.preflight.target.sha256}' is not the simulated target sha '${input.target.sha256}'`);
  }
  checkLayout(input.layout, input, problems);
}

export function buildReportV2(input: ReportInputV2): ReportV2 {
  const problems: string[] = [];
  checkIdentity(input, problems);
  const checks = reportChecks(input, problems);
  if (problems.length > 0) throw new ReportContractErrorV2(problems);

  const artifacts: ReportArtifacts = {
    reportPath: input.layout.reportPath,
    tracePath: input.layout.tracePath,
    summaryPath: input.layout.summaryPath,
  };
  const report: ReportV2 = {
    reportSchemaVersion: 2,
    scenario: input.identity,
    target: input.target,
    runtime: reportRuntimeV2(input.preflight),
    preflight: { ...input.preflight, scenario: input.identity },
    calls: input.calls.map((call) => ({
      callId: call.callId,
      key: call.key,
      occurrence: call.occurrence,
      params: call.params,
      openedAt: call.openedAt,
      settledAt: call.settledAt,
      outcome: call.outcome,
      reused: reusedCallIds(input.rawCalls).has(call.callId),
      ...(call.outcome !== "pending" && Object.hasOwn(call, "result") ? { result: call.result } : {}),
      ...(call.fault === undefined ? {} : { fault: call.fault }),
    })),
    controls: input.controls.map((control) => ({ index: control.index, kind: control.kind, targets: control.targets, at: control.at })),
    checks,
    execution: { outcome: input.execution.outcome, failureKind: input.execution.failureKind, partial: input.execution.partial },
    verdict: input.verdict,
    expectation: {
      matched: input.expectation.matched,
      expectedVerdict: input.expectation.expectedVerdict,
      failedChecks: input.expectation.failedChecks,
    },
    artifacts,
  };

  const validation = validateReportV2(report);
  if (!validation.valid) throw new ReportContractErrorV2(validation.problems.map((problem) => `${problem.path}: ${problem.message}`));
  return report;
}

/** Derived, never stored: a launch answered two raw calls when the ledger says so. */
function reusedCallIds(rawCalls: readonly { readonly reused: boolean; readonly launchCallId?: string | undefined }[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const raw of rawCalls) if (raw.reused && raw.launchCallId !== undefined) ids.add(raw.launchCallId);
  return ids;
}
