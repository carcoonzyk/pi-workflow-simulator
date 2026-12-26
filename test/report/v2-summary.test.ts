import test from "node:test";
import assert from "node:assert/strict";
import { PREDICATE_REGISTRY } from "../../src/predicates/index.ts";
import { buildReportV2 } from "../../src/report/v2/build.ts";
import { renderSummaryV2 } from "../../src/report/v2/summary.ts";
import { DRAFT_SINGLE, makeV2Fixture } from "./v2-fixtures.ts";

/**
 * `summary.md` for ReportV2 (identity #42 section 4).
 *
 * The summary must show the identity a reader needs to find the evidence again -
 * `reference`, `sourceKind` and the scenario sha - while still never copying
 * `params.task`: the task is arbitrary text that can carry a whole brief or a
 * credential, and the summary is the file a human pastes into a ticket.
 */
async function summaryOf(): Promise<{ readonly summary: string; readonly fixture: ReturnType<typeof makeV2Fixture> }> {
  const fixture = makeV2Fixture();
  fixture.base.write(DRAFT_SINGLE, fixture.base.single());
  const ran = await fixture.runReal(DRAFT_SINGLE);
  const input = fixture.inputFrom(ran);
  const report = buildReportV2(input);
  return { summary: renderSummaryV2({ layout: input.layout, report, faults: ran.run.faults }), fixture };
}

test("the summary carries the scenario identity a reader needs", async () => {
  const { summary, fixture } = await summaryOf();
  try {
    assert.match(summary, /^# Simulation summary/u);
    assert.ok(summary.includes("workflow-closeout/single-case"), "the logical reference must be quoted");
    assert.ok(summary.includes("draft"), "the sourceKind must be quoted");
    assert.ok(summary.includes("result.field@1"), "each check names the predicate that judged it");
    assert.ok(summary.includes(PREDICATE_REGISTRY.digest()), "the assertion implementation identity must be quoted");
  } finally {
    fixture.dispose();
  }
});

test("the summary never copies the task text", async () => {
  const { summary, fixture } = await summaryOf();
  try {
    assert.equal(summary.includes("do the thing"), false, "params.task belongs in report.json only");
    assert.equal(summary.includes("\"task\""), false);
  } finally {
    fixture.dispose();
  }
});

test("the summary cannot disagree with the report it renders", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const ran = await fixture.runReal(DRAFT_SINGLE);
    const input = fixture.inputFrom(ran);
    const report = buildReportV2(input);
    const summary = renderSummaryV2({ layout: input.layout, report, faults: [] });
    assert.ok(summary.includes(`**${report.verdict}**`), "the verdict is read from the report, never recomputed");
    assert.ok(summary.includes(report.scenario.sha256));
    assert.ok(summary.includes(report.target.sha256));
  } finally {
    fixture.dispose();
  }
});
