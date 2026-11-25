/**
 * Evidence regeneration (C1, pi-workflow-simulator#24).
 *
 * The one place that turns a ledger entry into a real `report.json` and back:
 * `tools/regenerate-evidence.mjs` (the manual/CLI entry) and
 * `test/docs/incident-ledger.test.ts` (the machine gate) both call these functions,
 * so "the path the test checks" and "the path the script writes" cannot diverge.
 *
 * Hermetic on purpose: the run cwd is a project fixture under (gitignored)
 * `artifacts/evidence/` with its own agent catalog, and the environment is empty.
 * A leg therefore cannot pass because the developer's `~/.pi` happened to be
 * readable, and regeneration works the same way on a clean machine.
 *
 * A missing report is regenerated; a report that disagrees with the ledger is an
 * error. Nothing here rewrites a declaration to match a report - that would turn
 * the evidence chain into a rubber stamp.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { simulateJson } from "../../src/cli/json-simulation.ts";
import type { SimulationVerdict } from "../../src/contracts/verdict.ts";
import { validateReportV1 } from "../../src/contracts/report.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { categoryForVerdict, exitCodeFor, type SimulationOutcome } from "../../src/report/outcome.ts";
import { INCIDENTS, REPO_ROOT, artifactsRoot, evidenceRunId, isJsonLeg, reportPathOf } from "./ledger.ts";
import type { LedgerLeg } from "./types.ts";
import { INDEX_FILE_NAME, incidentFileName, renderIncidentDoc, renderIndex } from "./render.ts";

/** How a caller rebuilds missing evidence by hand. */
export const REGENERATE_HINT = "node tools/regenerate-evidence.mjs";

/**
 * Where the rendered pages live.
 *
 * Module-internal since pi-workflow-simulator#95 (wave 10): `writeDocs()` is the entry
 * the tool calls, and the gate asserts the committed pages against *that* entry rather
 * than against this directory constant.
 */
const DOCS_DIR = join(REPO_ROOT, "docs", "incidents");

/**
 * Hermetic evidence root: agent catalog, empty home, transcripts.
 *
 * Under `/mnt/tmp` per the project rule (never `/tmp`), not under the repository:
 * only the reports themselves belong in `.pi/artifacts/runs/` (gitignored), and a
 * fixture project has no business being committable.
 */
export const EVIDENCE_ROOT = "/mnt/tmp/pi-workflow-simulator-evidence";

/** The project fixture whose `.pi/agents` satisfies every static agent name. */
export const EVIDENCE_PROJECT = join(EVIDENCE_ROOT, "project");

/** The user-config home of the fixture: empty on purpose. */
export const EVIDENCE_HOME = join(EVIDENCE_ROOT, "home");

const AGENT_NAMES = ["worker", "reviewer", "oracle", "delegate"] as const;

/** One minimal agent definition, in the frontmatter shape the preflight parses. */
function agentDefinition(name: string): string {
  return "---\nname: " + name + "\ndescription: " + name + " role for the incident evidence run.\n---\n";
}

/** Creates the fixture project + empty home if absent; returns the run cwd. */
export function ensureEvidenceProject(): string {
  const agents = join(EVIDENCE_PROJECT, ".pi", "agents");
  mkdirSync(agents, { recursive: true });
  mkdirSync(EVIDENCE_HOME, { recursive: true });
  for (const name of AGENT_NAMES) {
    const file = join(agents, name + ".md");
    if (!existsSync(file)) writeFileSync(file, agentDefinition(name));
  }
  return EVIDENCE_PROJECT;
}

/** Separator for the multiple problems of one artifact. */
const PROBLEM_SEPARATOR = "; ";

/** Field-for-field list equality (order included: the pipeline reds in declaration order). */
function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/**
 * Mechanism-level equality.
 *
 * The ledger records *mechanisms* ("continuation-carries-completed-ledger"); a
 * migrated carrier may assert one mechanism with several predicates, spelled
 * "<name>" plus "<name>/<aspect>" (contract #43 section 1's case decomposition,
 * already used by the R14/R15 carriers). Comparing the base names is therefore the
 * honest comparison: the mechanism set must be identical, and the exact predicate
 * set is pinned by the carrier document and by
 * `test/scenario/catalog-legs.test.ts`'s assertion census.
 */
function sameMechanisms(left: readonly string[], right: readonly string[]): boolean {
  const base = (names: readonly string[]): readonly string[] =>
    [...new Set(names.map((name) => name.split("/")[0] as string))].sort();
  return sameList(base(left), base(right));
}

function problemsOf(leg: LedgerLeg, problems: readonly string[]): never {
  throw new Error(
    leg.id + ": the evidence does not match the ledger: " + problems.join("; ") +
      ". If the change is intended, update docs/incidents/entries/ and re-run " + REGENERATE_HINT + ".",
  );
}

/** The parts of `report.json` the ledger makes claims about. */
export interface DiskReport {
  readonly verdict: SimulationVerdict;
  readonly scenario: { readonly path: string };
  readonly target: { readonly path: string; readonly sha256: string };
  readonly controls: readonly { readonly index: number; readonly kind: string; readonly targets: readonly string[] }[];
  readonly checks: readonly { readonly name: string; readonly status: string }[];
  readonly expectation: { readonly matched: boolean; readonly expectedVerdict: string; readonly failedChecks: readonly string[] };
  readonly artifacts: { readonly reportPath: string; readonly tracePath: string; readonly summaryPath: string };
}

/**
 * Runs one leg with the pinned run id.
 *
 * Every ledger leg is a JSON carrier, so it runs through the only pipeline there is
 * (`simulateJson`, ReportV2). A leg that somehow still names a module is a **hard
 * failure**, not a fallback: the ReportV1 path retired in pi-workflow-simulator#68,
 * and regenerating evidence from a mechanism that no longer exists would either
 * crash deeper down or - worse - produce an outcome nobody can reproduce.
 */
async function runLeg(leg: LedgerLeg): Promise<SimulationOutcome> {
  if (!isJsonLeg(leg)) {
    throw new Error(
      leg.id + " names " + leg.scenarioPath + ", which is not a .scenario.json/.pack.json carrier: the ReportV1 module pipeline retired in pi-workflow-simulator#68",
    );
  }
  return simulateJson({
    scenarioPath: join(REPO_ROOT, leg.scenarioPath),
    ...(leg.caseName === undefined ? {} : { caseName: leg.caseName }),
    cwd: ensureEvidenceProject(),
    homeDir: EVIDENCE_HOME,
    env: {},
    artifactsRoot: artifactsRoot(),
    runId: evidenceRunId(leg),
    watchdogMs: 30_000,
  });
}

/** Verifies the outcome a fresh run returned against the declaration. */
function verifyOutcome(leg: LedgerLeg, outcome: SimulationOutcome): void {
  const problems: string[] = [];
  if (outcome.outcomeCategory !== "expectation-matched") {
    problems.push("outcome " + outcome.outcomeCategory + " (" + outcome.message + ")");
  }
  if (outcome.verdict !== leg.verdict) problems.push("verdict " + String(outcome.verdict) + ", declared " + leg.verdict);
  if (outcome.exitCode !== leg.exitCode) problems.push("exit " + String(outcome.exitCode) + ", declared " + String(leg.exitCode));
  if (outcome.artifacts === null) problems.push("the run wrote no artifacts");
  else if (outcome.artifacts.reportPath !== reportPathOf(leg)) {
    problems.push("report landed at " + outcome.artifacts.reportPath + ", declared " + reportPathOf(leg));
  }
  if (!sameMechanisms(outcome.failedChecks, leg.failedChecks)) {
    problems.push("failed checks " + JSON.stringify(outcome.failedChecks) + ", declared " + JSON.stringify(leg.failedChecks));
  }
  if (problems.length > 0) problemsOf(leg, problems);
}

/**
 * The report on disk, or null when this machine has not regenerated it yet.
 *
 * A half-written or hand-edited artifact is a *named* failure, not a thrown
 * `SyntaxError`: the production ReportV1 validator decides whether the bytes are
 * a report at all, and the message says how to replace them.
 */
function reportOnDisk(leg: LedgerLeg): DiskReport | null {
  const path = reportPathOf(leg);
  if (!existsSync(path)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(leg.id + ": the report at " + path + " is not readable JSON (" + reason + "); re-run " + REGENERATE_HINT + " --force to replace it");
  }
  const validation = isJsonLeg(leg) ? validateReportV2(parsed) : validateReportV1(parsed);
  if (!validation.valid) {
    const problems = validation.problems.map((problem) => problem.path + ': ' + problem.message).join(PROBLEM_SEPARATOR);
    const version = isJsonLeg(leg) ? "ReportV2" : "ReportV1";
    throw new Error(leg.id + ": the report at " + path + " does not satisfy " + version + " (" + problems + "); re-run " + REGENERATE_HINT + " --force to replace it");
  }
  // SAFETY: the validator above accepted the bytes, and DiskReport names the subset
  // of report fields both schema versions spell the same way.
  return parsed as DiskReport;
}

/** Verifies a landed report against the declaration (verdict, red checks, digest, exit, path). */
function verifyReport(leg: LedgerLeg, report: DiskReport): void {
  const problems: string[] = [];
  if (report.verdict !== leg.verdict) problems.push("report verdict " + report.verdict + ", declared " + leg.verdict);
  if (report.scenario.path !== join(REPO_ROOT, leg.scenarioPath)) {
    problems.push("report scenario " + report.scenario.path + ", declared " + join(REPO_ROOT, leg.scenarioPath));
  }
  if (report.target.sha256 !== leg.targetSha256) problems.push("report target digest " + report.target.sha256 + ", declared " + leg.targetSha256);
  if (report.artifacts.reportPath !== reportPathOf(leg)) {
    problems.push("report records itself at " + report.artifacts.reportPath + ", ledger addresses " + reportPathOf(leg));
  }
  if (!report.expectation.matched) problems.push("the report's expectation is unmatched, so the run did not reproduce the scenario");
  if (!sameMechanisms(report.expectation.failedChecks, leg.failedChecks)) {
    problems.push("report failed checks " + JSON.stringify(report.expectation.failedChecks) + ", declared " + JSON.stringify(leg.failedChecks));
  }
  const declaredExit = exitCodeFor(categoryForVerdict(report.verdict, report.expectation.matched));
  if (declaredExit !== leg.exitCode) problems.push("report maps to exit " + String(declaredExit) + ", declared " + String(leg.exitCode));

  const red = report.checks.filter((check) => check.status !== "passed");
  if (!sameMechanisms(red.map((check) => check.name), leg.failedChecks)) {
    problems.push("report red checks " + JSON.stringify(red.map((check) => check.name)) + ", declared " + JSON.stringify(leg.failedChecks));
  }
  const notFailed = red.filter((check) => check.status !== "failed");
  if (notFailed.length > 0) {
    problems.push("red checks that are not precise failures: " + JSON.stringify(notFailed.map((check) => check.name + ":" + check.status)));
  }
  const emptyControls = report.controls.filter((control) => control.targets.length === 0);
  if (emptyControls.length > 0) {
    problems.push("control steps with no key@occurrence target: " + JSON.stringify(emptyControls.map((control) => control.index)));
  }
  if (problems.length > 0) problemsOf(leg, problems);
}

/**
 * Replaces a report that exists but no longer describes the current simulator.
 *
 * Only for the explicit `--force` path of the script: the ledger never rewrites
 * evidence on its own, and the test never deletes anything. A *target* change
 * already lands in a different digest directory, so this is only about a
 * simulator change (new verdict or a new check) that the declaration follows.
 */
export function discardEvidence(leg: LedgerLeg): void {
  rmSync(join(reportPathOf(leg), ".."), { recursive: true, force: true });
}

/** Regenerates a missing report, then verifies whatever is on disk. */
export async function ensureEvidence(leg: LedgerLeg): Promise<{ readonly report: DiskReport; readonly regenerated: boolean }> {
  let report = reportOnDisk(leg);
  let regenerated = false;
  if (report === null) {
    const outcome = await runLeg(leg);
    verifyOutcome(leg, outcome);
    regenerated = true;
    report = reportOnDisk(leg);
    if (report === null) {
      throw new Error(
        leg.id + ": the run reported artifacts at " + reportPathOf(leg) + " but nothing is on disk; re-run " + REGENERATE_HINT + " --force if the directory is stale",
      );
    }
  }
  verifyReport(leg, report);
  return { report, regenerated };
}

/** One rendered page; the return shape of {@link renderDocs}, not a publishable type. */
interface DocFile {
  readonly path: string;
  readonly content: string;
}

/** The pages the ledger renders, in commit order (incidents first, index last). */
function renderDocs(): readonly DocFile[] {
  return [
    ...INCIDENTS.map((incident) => ({ path: join(DOCS_DIR, incidentFileName(incident)), content: renderIncidentDoc(incident) })),
    { path: join(DOCS_DIR, INDEX_FILE_NAME), content: renderIndex(INCIDENTS) },
  ];
}

/** Writes every rendered page; returns the paths written. */
export function writeDocs(): readonly string[] {
  const written: string[] = [];
  for (const doc of renderDocs()) {
    writeFileSync(doc.path, doc.content);
    written.push(doc.path);
  }
  return written;
}
