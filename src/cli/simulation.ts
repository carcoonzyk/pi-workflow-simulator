/**
 * The single simulation entry (lane B2, pi-workflow-simulator#20 item 2-4; design
 * #7 section 2).
 *
 * The CLI command and the Codemode tool are both thin adapters over this function,
 * which is why "same scenario, same verdict" is a structural property instead of a
 * convention: there is only one pipeline.
 *
 * ```text
 * load scenario module (only loader site)
 *   -> explicit cwd (flag, else the scenario's own context)
 *   -> runScenario (preflight gate, kernel, Fake Launch, checks, verdict, expectation)
 *   -> layout + report.json + trace.jsonl + summary.md, read back and stat'ed
 *   -> outcome category + exit code
 * ```
 *
 * Three failure shapes never become a verdict:
 *
 * - the scenario cannot be loaded or the preflight refuses: exit 2, no report,
 *   because no simulation started (design #7 section 4);
 * - the runner throws: exit 4, no report, because the evidence cannot be trusted;
 * - the report cannot be built, written or verified: exit 4 **even when the
 *   verdict was PASS**. `SimulationOutcome.verdict` still names what the run
 *   decided, and `artifacts: null` is the machine-readable statement that the
 *   verdict has no evidence behind it.
 */
import { PreflightRefusedError } from "../preflight/index.ts";
import type { PreflightError } from "../contracts/preflight.ts";
import type { ReportArtifacts } from "../contracts/report.ts";
import { runScenario, type ScenarioRunResult } from "../scenario/index.ts";
import {
  artifactsRootFor,
  buildReportV1,
  categoryForVerdict,
  exitCodeFor,
  renderSummary,
  reportLayout,
  tallyChecks,
  writeReportArtifacts,
  type ReportLayout,
  type SimulationOutcome,
} from "../report/index.ts";
import { loadScenarioModule, readScenarioContext } from "./load-scenario.ts";

export interface SimulationRequest {
  /** Absolute path to the scenario module. */
  readonly scenarioPath: string;
  /** Explicit run cwd; when omitted the scenario's `context.cwd` is used, never the shell's. */
  readonly cwd?: string;
  /** Test seam / already-imported namespace: skips the loader entirely. */
  readonly scenarioModule?: unknown;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly watchdogMs?: number;
  /** Test seam: pin the run directory instead of deriving one from the clock. */
  readonly runId?: string;
  readonly now?: Date;
  /** Test seam: override `<cwd>/artifacts/runs`. */
  readonly artifactsRoot?: string;
}

const NO_CHECKS = { passed: 0, failed: 0, error: 0 } as const;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What the pipeline needs before the preflight: the module and its cwd. */
type ResolvedInput =
  | { readonly ok: true; readonly namespace: unknown; readonly cwd: string | null }
  | { readonly ok: false; readonly errors: readonly PreflightError[] };

/** Module loading and the explicit-cwd rule, in the order design #7 section 2 states them. */
async function resolveInput(request: SimulationRequest): Promise<ResolvedInput> {
  let namespace = request.scenarioModule;
  if (namespace === undefined) {
    const loaded = await loadScenarioModule(request.scenarioPath);
    if (!loaded.ok) return { ok: false, errors: [loaded.error] };
    namespace = loaded.namespace;
  }
  if (request.cwd !== undefined) return { ok: true, namespace, cwd: request.cwd };
  const context = readScenarioContext(namespace);
  if (!context.ok) return { ok: false, errors: [context.error] };
  return { ok: true, namespace, cwd: context.cwd };
}

function refused(scenarioPath: string, errors: readonly PreflightError[]): SimulationOutcome {
  return {
    outcomeCategory: "preflight-refused",
    exitCode: exitCodeFor("preflight-refused"),
    verdict: null,
    expectationMatched: null,
    scenarioPath,
    targetPath: null,
    scenarioIdentity: null,
    issues: [],
    artifacts: null,
    failedChecks: [],
    faultCodes: [],
    checks: NO_CHECKS,
    calls: 0,
    message: errors.map((error) => `${error.kind}: ${error.message}`).join("; "),
  };
}

function crashed(scenarioPath: string, error: unknown): SimulationOutcome {
  return {
    outcomeCategory: "simulation-error",
    exitCode: exitCodeFor("simulation-error"),
    verdict: null,
    expectationMatched: null,
    scenarioPath,
    targetPath: null,
    scenarioIdentity: null,
    issues: [],
    artifacts: null,
    failedChecks: [],
    faultCodes: [],
    checks: NO_CHECKS,
    calls: 0,
    message: `the runner failed before producing a verdict: ${messageOf(error)}`,
  };
}

function reportFailed(run: ScenarioRunResult, error: unknown, layout: ReportLayout | null): SimulationOutcome {
  const where = layout === null ? "" : ` at ${layout.dir}`;
  return {
    outcomeCategory: "report-failed",
    exitCode: exitCodeFor("report-failed"),
    verdict: run.verdict,
    expectationMatched: run.expectation.matched,
    scenarioPath: run.scenario.path,
    targetPath: run.target.path,
    scenarioIdentity: null,
    issues: [],
    artifacts: null,
    failedChecks: run.expectation.failedChecks,
    faultCodes: run.faults.map((fault) => fault.code),
    checks: tallyChecks(run.checks),
    calls: run.calls.length,
    message: `the ${run.verdict} verdict could not be turned into evidence${where}: ${messageOf(error)}`,
  };
}

function layoutFor(run: ScenarioRunResult, request: SimulationRequest): ReportLayout {
  return reportLayout({
    root: request.artifactsRoot ?? artifactsRootFor(run.preflight.cwd),
    scenarioPath: run.scenario.path,
    targetDigest: run.target.sha256,
    ...(request.runId === undefined ? {} : { runId: request.runId }),
    ...(request.now === undefined ? {} : { now: request.now }),
  });
}

/** Land the three artifacts, then describe what the run decided. */
function deliver(run: ScenarioRunResult, request: SimulationRequest): SimulationOutcome {
  let layout: ReportLayout | null = null;
  let artifacts: ReportArtifacts;
  try {
    layout = layoutFor(run, request);
    const paths: ReportArtifacts = { reportPath: layout.reportPath, tracePath: layout.tracePath, summaryPath: layout.summaryPath };
    const report = buildReportV1({
      scenario: run.scenario,
      target: run.target,
      preflight: run.preflight,
      calls: run.calls,
      rawCalls: run.rawCalls,
      controls: run.controls,
      checks: run.checks,
      execution: run.execution,
      verdict: run.verdict,
      expectation: run.expectation,
      artifacts: paths,
    });
    const summary = renderSummary({ layout, report, faults: run.faults });
    artifacts = writeReportArtifacts({ layout, report, events: run.kernel?.trace ?? [], summary });
  } catch (error) {
    return reportFailed(run, error, layout);
  }

  const category = categoryForVerdict(run.verdict, run.expectation.matched);
  const faultText = run.faults.map((fault) => `${fault.code} (${fault.message})`).join("; ");
  return {
    outcomeCategory: category,
    exitCode: exitCodeFor(category),
    verdict: run.verdict,
    expectationMatched: run.expectation.matched,
    scenarioPath: run.scenario.path,
    targetPath: run.target.path,
    scenarioIdentity: null,
    issues: [],
    artifacts,
    failedChecks: run.expectation.failedChecks,
    faultCodes: run.faults.map((fault) => fault.code),
    checks: tallyChecks(run.checks),
    calls: run.calls.length,
    message:
      run.verdict === "SIMULATION_ERROR" && run.faults.length > 0
        ? `runner faults: ${faultText}`
        : `${run.verdict}: ${run.expectation.matched ? "the run matched its expectation" : "the run did not match its expectation"}`,
  };
}

export async function simulate(request: SimulationRequest): Promise<SimulationOutcome> {
  const resolved = await resolveInput(request);
  if (!resolved.ok) return refused(request.scenarioPath, resolved.errors);

  let run: ScenarioRunResult;
  try {
    run = await runScenario({
      scenarioPath: request.scenarioPath,
      ...(resolved.cwd === null ? {} : { cwd: resolved.cwd }),
      ...(request.env === undefined ? {} : { env: request.env }),
      ...(request.homeDir === undefined ? {} : { homeDir: request.homeDir }),
      ...(request.watchdogMs === undefined ? {} : { watchdogMs: request.watchdogMs }),
      scenarioModule: resolved.namespace,
    });
  } catch (error) {
    if (error instanceof PreflightRefusedError) return refused(request.scenarioPath, error.errors);
    return crashed(request.scenarioPath, error);
  }
  return deliver(run, request);
}
