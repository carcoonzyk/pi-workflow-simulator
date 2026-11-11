/**
 * The single JSON simulation entry (lane A4, ticket #53; delivery contract #45).
 *
 * Both delivery surfaces call this function - the CLI `run` branch for
 * `.scenario.json`/`.pack.json` and the `simulate_workflow` Codemode tool - so "same
 * input, same verdict, same identity" is structural rather than a convention. The
 * only adapter difference is how the outcome is rendered.
 *
 * Order:
 *
 * 1. resolve the selector (scenario XOR catalogId);
 * 2. compile + run through A1/A2/A3 (`runJsonScenarioCase`);
 * 3. cross-check the actual snapshot against the catalog entry, if there was one;
 * 4. compose the identity layout, ReportV2, trace and summary, then write and read
 *    them back;
 * 5. map the verdict onto an outcome category and exit code.
 *
 * Four failure shapes never become a verdict:
 *
 * - a wrong call (both selectors, neither, a relative path): exit 2, `usage-error`
 *   or `preflight-refused` with located issues;
 * - refused bytes or an unknown predicate: exit 2, `preflight-refused`, zero
 *   launches and zero reports;
 * - a stale/renamed catalog entry: exit 2, because the index is discovery only and
 *   the snapshot did not match it;
 * - a report that cannot be built, written or read back: exit 4 `report-failed`,
 *   even when the verdict was PASS - a verdict without artifacts is not evidence.
 */
import { PACKAGE_ROOT } from "../catalog/paths.ts";
import { verifyCatalogSnapshot } from "../catalog/verify.ts";
import type { CatalogIndexEntry } from "../catalog/types.ts";
import { artifactsRootFor } from "../report/layout.ts";
import { categoryForVerdict, exitCodeFor, tallyChecks, type SimulationOutcome } from "../report/outcome.ts";
import { buildReportV2 } from "../report/v2/build.ts";
import { reportLayoutV2 } from "../report/v2/layout.ts";
import { renderSummaryV2 } from "../report/v2/summary.ts";
import { writeReportV2Artifacts } from "../report/v2/write.ts";
import type { ValidationIssue } from "../scenario/json/issues.ts";
import type { JsonScenarioIdentityV2 } from "../scenario/json/types.ts";
import { runJsonScenarioCase, type RanScenarioCase } from "../scenario/run-json-case.ts";
import { resolveJsonRequest, usageIssue } from "./json-request.ts";

export interface JsonSimulationRequest {
  readonly scenarioPath?: string | undefined;
  readonly catalogId?: string | undefined;
  readonly caseName?: string | undefined;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly homeDir?: string | undefined;
  readonly watchdogMs?: number | undefined;
  readonly runId?: string | undefined;
  readonly now?: Date | undefined;
  readonly artifactsRoot?: string | undefined;
  /** Test seam: the package root the catalog index is read from. */
  readonly packageRoot?: string | undefined;
}

const NO_CHECKS = { passed: 0, failed: 0, error: 0 } as const;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeIssues(issues: readonly ValidationIssue[]): string {
  return issues.map((issue) => `${issue.code} ${issue.pointer}: ${issue.message}`).join("; ");
}

function refused(issues: readonly ValidationIssue[], message: string): SimulationOutcome {
  return {
    outcomeCategory: "preflight-refused",
    exitCode: exitCodeFor("preflight-refused"),
    verdict: null,
    expectationMatched: null,
    scenarioPath: null,
    targetPath: null,
    scenarioIdentity: null,
    issues,
    artifacts: null,
    failedChecks: [],
    faultCodes: [],
    checks: NO_CHECKS,
    calls: 0,
    message,
  };
}

function wrongCall(issues: readonly ValidationIssue[], message: string): SimulationOutcome {
  return { ...refused(issues, message), outcomeCategory: "usage-error", exitCode: exitCodeFor("usage-error") };
}

function crashed(message: string): SimulationOutcome {
  return {
    outcomeCategory: "simulation-error",
    exitCode: exitCodeFor("simulation-error"),
    verdict: null,
    expectationMatched: null,
    scenarioPath: null,
    targetPath: null,
    scenarioIdentity: null,
    issues: [],
    artifacts: null,
    failedChecks: [],
    faultCodes: [],
    checks: NO_CHECKS,
    calls: 0,
    message,
  };
}

/** The verdict survived, the evidence did not: exit 4 and `artifacts: null`. */
function reportFailed(ran: RanScenarioCase, identity: JsonScenarioIdentityV2, error: unknown): SimulationOutcome {
  return {
    outcomeCategory: "report-failed",
    exitCode: exitCodeFor("report-failed"),
    verdict: ran.run.verdict,
    expectationMatched: ran.run.expectation.matched,
    scenarioPath: ran.scenario.identity.path,
    targetPath: ran.run.target.path,
    scenarioIdentity: identity,
    issues: [],
    artifacts: null,
    failedChecks: ran.run.expectation.failedChecks,
    faultCodes: ran.run.faults.map((fault) => fault.code),
    checks: tallyChecks(ran.run.checks),
    calls: ran.run.calls.length,
    message: `the ${ran.run.verdict} verdict could not be turned into evidence: ${messageOf(error)}`,
  };
}

/** Land the three artifacts in the identity directory, then describe what happened. */
function deliver(ran: RanScenarioCase, request: JsonSimulationRequest): SimulationOutcome {
  const identity = ran.scenario.identity;
  let artifacts;
  try {
    const layout = reportLayoutV2({
      root: request.artifactsRoot ?? artifactsRootFor(ran.run.preflight.cwd),
      identity,
      targetDigest: ran.run.target.sha256,
      ...(request.runId === undefined ? {} : { runId: request.runId }),
      ...(request.now === undefined ? {} : { now: request.now }),
    });
    const report = buildReportV2({
      identity,
      document: ran.scenario.document,
      checkIdentities: ran.scenario.checks,
      preflight: ran.run.preflight,
      target: ran.run.target,
      layout,
      calls: ran.run.calls,
      rawCalls: ran.run.rawCalls,
      controls: ran.run.controls,
      checks: ran.run.checks,
      execution: ran.run.execution,
      verdict: ran.run.verdict,
      expectation: ran.run.expectation,
    });
    const summary = renderSummaryV2({ layout, report, faults: ran.run.faults });
    artifacts = writeReportV2Artifacts({ layout, report, events: ran.run.kernel?.trace ?? [], summary });
  } catch (error) {
    return reportFailed(ran, identity, error);
  }

  const category = categoryForVerdict(ran.run.verdict, ran.run.expectation.matched);
  const matched = ran.run.expectation.matched ? "the run matched its expectation" : "the run did not match its expectation";
  return {
    outcomeCategory: category,
    exitCode: exitCodeFor(category),
    verdict: ran.run.verdict,
    expectationMatched: ran.run.expectation.matched,
    scenarioPath: identity.path,
    targetPath: ran.run.target.path,
    scenarioIdentity: identity,
    issues: [],
    artifacts,
    failedChecks: ran.run.expectation.failedChecks,
    faultCodes: ran.run.faults.map((fault) => fault.code),
    checks: tallyChecks(ran.run.checks),
    calls: ran.run.calls.length,
    message: `${ran.run.verdict}: ${matched}`,
  };
}

export async function simulateJson(request: JsonSimulationRequest): Promise<SimulationOutcome> {
  const resolved = resolveJsonRequest({
    scenarioPath: request.scenarioPath,
    catalogId: request.catalogId,
    caseName: request.caseName,
    packageRoot: request.packageRoot ?? PACKAGE_ROOT,
  });
  if (!resolved.ok) {
    // Two refusal families, one surface: a wrong call keeps A3's usage code as a
    // prefix, a wrong document keeps A1's issue codes and pointers.
    if ("usage" in resolved) return wrongCall([usageIssue(resolved.usage)], `${resolved.usage.code}: ${resolved.usage.message}`);
    return wrongCall(resolved.issues, describeIssues(resolved.issues));
  }

  let ran: RanScenarioCase;
  try {
    const outcome = await runJsonScenarioCase({
      path: resolved.path,
      ...(resolved.caseName === null ? {} : { case: resolved.caseName }),
      ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
      ...(request.env === undefined ? {} : { env: request.env }),
      ...(request.homeDir === undefined ? {} : { homeDir: request.homeDir }),
      ...(request.watchdogMs === undefined ? {} : { watchdogMs: request.watchdogMs }),
    });
    if (outcome.status === "usage-error") {
      return wrongCall([usageIssue(outcome.usage)], `${outcome.usage.code}: ${outcome.usage.message}`);
    }
    if (outcome.status === "invalid") return refused(outcome.issues, describeIssues(outcome.issues));
    if (outcome.status === "preflight-refused") {
      return refused([], outcome.errors.map((error) => `${error.kind}: ${error.message}`).join("; "));
    }
    ran = outcome.result;
  } catch (error) {
    return crashed(`the runner failed before producing a verdict: ${messageOf(error)}`);
  }

  const entry: CatalogIndexEntry | null = resolved.catalog;
  if (entry !== null) {
    const verified = verifyCatalogSnapshot(entry, ran.scenario.identity);
    if (!verified.ok) return refused(verified.issues, describeIssues(verified.issues));
  }
  return deliver(ran, request);
}
