import test from "node:test";
import assert from "node:assert/strict";
import { buildReportV1, renderSummary } from "../../src/report/index.ts";
import { reportLayout } from "../../src/report/layout.ts";
import type { ScenarioFault } from "../../src/scenario/types.ts";
import { TARGET_DIGEST, artifactsUnder, callProjection, checkRecord, rawCall, reportInput } from "./fixtures.ts";

/**
 * `summary.md` (pi-workflow-simulator#20 item 1; design #7 section 5).
 *
 * The negative control is a sentinel that really is in the call params: the report
 * carries it (evidence), the summary must not (a file a human pastes into an issue).
 */
const SENTINEL = "SENTINEL_TASK_TEXT_never_in_the_summary";
const LAYOUT = reportLayout({ root: "/mnt/tmp/pws-summary/artifacts/runs", scenarioPath: "/mnt/tmp/pws-summary/demo.ts", targetDigest: TARGET_DIGEST, runId: "run-1" });

function render(faults: readonly ScenarioFault[] = []): { readonly report: ReturnType<typeof buildReportV1>; readonly summary: string } {
  const report = buildReportV1(
    reportInput({
      artifacts: artifactsUnder(LAYOUT.dir),
      calls: [
        callProjection({ params: { agent: "worker", task: `${SENTINEL}: implement the ticket` } }),
        callProjection({ callId: "call-2", key: "104-r1", openedAt: 3, settledAt: null, outcome: "pending", params: { agent: "reviewer", task: "review" } }),
        // (the pending launch keeps the builder's default result, which the report
        // build drops; the summary must show "pending" regardless)
      ],
      rawCalls: [rawCall(), rawCall({ callId: "raw-2", key: "104-r1", launchCallId: "call-2" })],
      checks: [checkRecord("public-result", "passed"), checkRecord("retry-carries-current-worker-output", "failed", "reviewer task does not carry the worker output")],
      verdict: "VIOLATION",
      expectation: { matched: true, expectedVerdict: "VIOLATION", failedChecks: ["retry-carries-current-worker-output"] },
      execution: { outcome: "completed", failureKind: null, partial: true },
    }),
  );
  return { report, summary: renderSummary({ layout: LAYOUT, report, faults }) };
}

test("the summary states the judgement and the evidence, never the task text", () => {
  const { report, summary } = render();
  assert.equal(summary.includes(SENTINEL), false, "the task text must not be copied into the summary");
  assert.equal(JSON.stringify(report.calls).includes(SENTINEL), true, "the control is real: the report does carry it");
  assert.match(summary, /# Simulation summary — demo/u);
  assert.match(summary, /\*\*VIOLATION\*\*/u);
  assert.match(summary, /Expectation: matched \(expected VIOLATION\)/u);
  assert.match(summary, /retry-carries-current-worker-output/u);
  assert.match(summary, /reviewer task does not carry the worker output/u);
  assert.match(summary, /pending/u, "a pending launch is shown as pending, never as settled");
  assert.match(summary, /104-r1@1/u);
  // The three artifact paths are the only paths the summary promises to name.
  for (const path of [report.artifacts.reportPath, report.artifacts.tracePath, report.artifacts.summaryPath]) {
    assert.ok(summary.includes(path), `the summary must name ${path}`);
  }
});

test("runner faults are named in the summary even though ReportV1 has no field for them", () => {
  const faults: readonly ScenarioFault[] = [
    { code: "unknown-call", message: "no result table entry for 'ghost@1'; the table describes every launch the scenario expects" },
  ];
  const { summary } = render(faults);
  assert.match(summary, /## Faults \(1\)/u);
  assert.match(summary, /`unknown-call`/u);
  assert.match(summary, /no result table entry/u);
});

test("the summary is a read-only projection of the report, not a second judgement", () => {
  const { report, summary } = render();
  // Every check row and every launch row of the report is in the table: a summary
  // that dropped one would hide evidence the report still has.
  for (const check of report.checks) assert.ok(summary.includes(check.name), check.name);
  for (const call of report.calls) assert.ok(summary.includes(`${call.key}@${call.occurrence}`), call.key);
  assert.match(summary, /Call params and target script text are recorded in report.json only/u);
});
