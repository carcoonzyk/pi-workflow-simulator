/**
 * `summary.md` (lane B2, pi-workflow-simulator#20 item 1; design #7 sections 3 and 5).
 *
 * The human summary answers "what was judged, on what evidence, and where is the
 * machine record" and nothing else. Two rules shape it:
 *
 * - **no task text.** Design #7 section 5 keeps `params.task` in `report.json` for
 *   evidence and requires the summary not to copy it, so this renderer never reads
 *   `calls[].params` at all. A `task` is arbitrary text (it can carry credentials
 *   or an entire brief) and copying it into the file a human pastes into an issue
 *   is exactly the leak the design forbids;
 * - **no verdict derivation.** Every value printed here is read from `ReportV1`;
 *   the summary cannot disagree with the report because it computes nothing.
 *
 * What it does print beyond the report: the runner fault codes. `ReportV1` (A0's
 * frozen contract) has no runner-fault slot, so a `SIMULATION_ERROR` caused by a
 * control contradiction would otherwise be an unexplained verdict. The codes are
 * printed here and returned by both delivery surfaces; the missing report field is
 * recorded as a contract gap on pi-workflow-simulator#20.
 */
import type { ReportV1 } from "../contracts/report.ts";
import type { ScenarioFault } from "../scenario/types.ts";
import type { ReportLayout } from "./layout.ts";

const MESSAGE_LIMIT = 240;

/** One line, bounded, and safe inside a markdown table cell. */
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

export interface SummaryInput {
  readonly layout: ReportLayout;
  readonly report: ReportV1;
  readonly faults: readonly ScenarioFault[];
}

export function renderSummary(input: SummaryInput): string {
  const { layout, report, faults } = input;
  const expectation = report.expectation;
  const blocks: string[] = [];

  blocks.push(`# Simulation summary — ${layout.scenarioId}`);
  blocks.push(
    [
      `- Verdict: **${report.verdict}**`,
      `- Expectation: ${expectation.matched ? "matched" : "not matched"} (expected ${expectation.expectedVerdict})`,
      `- Execution: ${report.execution.outcome} (failure kind: ${report.execution.failureKind ?? "none"}, partial: ${report.execution.partial})`,
      `- Scenario: \`${report.scenario.path}\` (contract v${report.scenario.contractVersion})`,
      `- Target: \`${report.target.path}\` (sha256 \`${report.target.sha256}\`)`,
      `- Preflight: ${report.preflight.status} (cwd \`${report.preflight.cwd}\`, agent scope ${report.preflight.agentScope}, agentsDigest \`${report.preflight.agentsDigest}\`, spawn budget ${report.preflight.spawnBudget.required}/${report.preflight.spawnBudget.limit})`,
      `- Runtime: ${report.runtime.name} ${report.runtime.version} — compatibility source ${report.runtime.compatibilitySource.project} ${report.runtime.compatibilitySource.version} @ \`${report.runtime.compatibilitySource.commit}\` (${report.runtime.compatibilitySource.license})`,
    ].join("\n"),
  );

  const tally = { passed: 0, failed: 0, error: 0 };
  for (const check of report.checks) tally[check.status] += 1;
  blocks.push(
    [
      `## Checks (${report.checks.length}: ${tally.passed} passed, ${tally.failed} failed, ${tally.error} error)`,
      "",
      table(
        ["check", "status", "detail"],
        report.checks.map((check) => [cell(check.name), check.status, check.message === undefined ? "" : cell(check.message)]),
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
