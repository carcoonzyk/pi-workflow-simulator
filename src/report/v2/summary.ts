/**
 * `summary.md` for a ReportV2 run (identity #42 section 4).
 *
 * Same two rules as the V1 summary, plus the v2 identity block:
 *
 * - **no task text**: `calls[].params` is never read, so `params.task` (arbitrary
 *   text that can carry a credential) cannot reach the file a human pastes into a
 *   ticket;
 * - **no verdict derivation**: every printed value is read from the report, so the
 *   summary cannot disagree with it.
 *
 * What it adds is the identity a reader needs to find the evidence again without
 * the path: `reference`, `sourceKind`, `sha256` and the predicate registry digest.
 * The path itself lives in the preflight line, which is internal evidence and not
 * part of the shared copy.
 */
import type { ScenarioFault } from "../../scenario/types.ts";
import type { ReportLayoutV2 } from "./layout.ts";
import type { ReportV2 } from "./types.ts";

const MESSAGE_LIMIT = 240;

function cell(text: string): string {
  const single = text.replace(/\s+/gu, " ").trim();
  const bounded = single.length <= MESSAGE_LIMIT ? single : `${single.slice(0, MESSAGE_LIMIT - 1)}…`;
  return bounded.replace(/\|/gu, "\\|");
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`];
  for (const row of rows) lines.push(`| ${row.join(" | ")} |`);
  return lines.join("\n");
}

export interface SummaryInputV2 {
  readonly layout: ReportLayoutV2;
  readonly report: ReportV2;
  readonly faults: readonly ScenarioFault[];
}

export function renderSummaryV2(input: SummaryInputV2): string {
  const { layout, report, faults } = input;
  const identity = report.scenario;
  const blocks: string[] = [];

  blocks.push(`# Simulation summary — ${layout.refSlug}`);
  blocks.push(
    [
      `- Verdict: **${report.verdict}**`,
      `- Expectation: ${report.expectation.matched ? "matched" : "not matched"} (expected ${report.expectation.expectedVerdict})`,
      `- Execution: ${report.execution.outcome} (failure kind: ${report.execution.failureKind ?? "none"}, partial: ${report.execution.partial})`,
      `- Scenario: \`${identity.reference}\` (sourceKind ${identity.sourceKind}, contract v${identity.contractVersion}, sha256 \`${identity.sha256}\`)`,
      `- Target: sha256 \`${report.target.sha256}\``,
      `- Preflight: ${report.preflight.status} (cwd \`${report.preflight.cwd}\`, agent scope ${report.preflight.agentScope}, agentsDigest \`${report.preflight.agentsDigest}\`, spawn budget ${report.preflight.spawnBudget.required}/${report.preflight.spawnBudget.limit})`,
      `- Runtime: ${report.runtime.name} ${report.runtime.version} — predicate registry \`${report.runtime.predicateRegistryDigest}\`, compatibility source ${report.runtime.compatibilitySource.project} ${report.runtime.compatibilitySource.version} @ \`${report.runtime.compatibilitySource.commit}\` (${report.runtime.compatibilitySource.license})`,
    ].join("\n"),
  );

  const tally = { passed: 0, failed: 0, error: 0 };
  for (const check of report.checks) tally[check.status] += 1;
  blocks.push(
    [
      `## Checks (${report.checks.length}: ${tally.passed} passed, ${tally.failed} failed, ${tally.error} error)`,
      "",
      table(
        ["check", "predicate", "status", "detail"],
        report.checks.map((check) => [cell(check.name), `\`${check.predicate}\``, check.status, check.message === undefined ? "" : cell(check.message)]),
      ),
    ].join("\n"),
  );

  blocks.push(
    [
      `## Launches (${report.calls.length})`,
      "",
      table(
        ["key@occurrence", "outcome", "openedAt", "settledAt", "reused"],
        report.calls.map((call) => [
          cell(`${call.key}@${call.occurrence}`),
          call.outcome,
          String(call.openedAt),
          call.settledAt === null ? "pending" : String(call.settledAt),
          String(call.reused),
        ]),
      ),
    ].join("\n"),
  );

  blocks.push(
    [
      `## Control steps (${report.controls.length})`,
      "",
      report.controls.length === 0
        ? "None: every launch settled without an explicit control step."
        : table(
            ["#", "kind", "targets", "at"],
            report.controls.map((control) => [
              String(control.index),
              control.kind,
              control.targets.length === 0 ? "" : cell(control.targets.join(", ")),
              String(control.at),
            ]),
          ),
    ].join("\n"),
  );

  blocks.push(
    [
      `## Faults (${faults.length})`,
      "",
      faults.length === 0
        ? "None: the runner and the control table agreed with the script."
        : faults.map((fault) => `- \`${fault.code}\`: ${cell(fault.message)}`).join("\n"),
    ].join("\n"),
  );

  blocks.push(
    [
      "## Artifacts",
      "",
      `- report.json — \`${report.artifacts.reportPath}\``,
      `- trace.jsonl — \`${report.artifacts.tracePath}\``,
      `- summary.md — \`${report.artifacts.summaryPath}\``,
      "",
      "_Call params and target script text are recorded in report.json only; this summary never copies them._",
    ].join("\n"),
  );

  return `${blocks.join("\n\n")}\n`;
}
