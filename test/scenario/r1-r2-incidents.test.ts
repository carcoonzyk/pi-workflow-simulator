import test from "node:test";
import assert from "node:assert/strict";
import { applyR1Fix, applyR2Fix } from "../../scenarios/fixtures/parallel-chains/patches.ts";
import { R1_CHECK_NAMES, R1_PAYLOAD, R1_PROJECT, R1_TICKET } from "../../scenarios/r1/definition.ts";
import r1Defect from "../../scenarios/r1/defect-retry-loses-context.ts";
import r1Fix from "../../scenarios/r1/fix-retry-carries-context.ts";
import { R2_CHECK_NAMES, R2_PROJECT, R2_TICKET } from "../../scenarios/r2/definition.ts";
import r2Defect from "../../scenarios/r2/defect-undelivered-counted-as-passed.ts";
import r2Fix from "../../scenarios/r2/fix-undelivered-not-counted.ts";
import r2Control from "../../scenarios/r2/control-delivered-still-passes.ts";
import type { ScenarioRunResult } from "../../src/scenario/index.ts";
import {
  callOf,
  callSequence,
  childOutput,
  reportOf,
  sectionBody,
  summaryCount,
  summaryOf,
  taskOf,
  ticketRecords,
} from "../../scenarios/shared/evidence.ts";
import { checkMessage, fixtureDigest, fixtureText, notPassedCheckNames, runIncident } from "./r1-r2-harness.ts";

/**
 * R1 / R2 four-leg evidence (lane B3, pi-workflow-simulator#18).
 *
 * Shape of every incident here (design #6 section 3):
 *
 * - the **defect leg** simulates the frozen `dist/parallel-chains.js` bytes and
 *   must be VIOLATION with *exactly one* failed check - the named one;
 * - the **fix leg** simulates a documented counterfactual over the same bytes and
 *   must be PASS with no failed check.
 *
 * The provenance tests are not decoration: without them "the defect leg is the
 * real target" and "the fix leg is only the documented patch" would be a claim in
 * a Markdown file instead of a property of the committed bytes.
 */

/** sha256 of `dist/parallel-chains.js` at `subagent-workflows` d2ad4a0 (see SOURCE.md). */
const DIST_DEFECT_SHA = "e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3";

/** The two defect lines the frozen target must still carry - one per incident. */
const DEFECT_LINES = {
  r1: "task: reviewerTask(t, round && null),",
  r2: "const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output));",
} as const;

/** Lines removed/added between two texts, counted as multisets (insertions shift nothing). */
function lineDelta(before: string, after: string): { readonly removed: number; readonly added: number } {
  const counts = new Map<string, number>();
  for (const line of before.split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);
  for (const line of after.split("\n")) counts.set(line, (counts.get(line) ?? 0) - 1);
  let removed = 0;
  let added = 0;
  for (const delta of counts.values()) {
    if (delta > 0) removed += delta;
    else added -= delta;
  }
  return { removed, added };
}

function passChain(result: ScenarioRunResult): string {
  return JSON.stringify(result.checks.filter((check) => check.status !== "passed"));
}

test("the frozen defect target is the committed dist artifact, byte for byte", () => {
  assert.equal(
    fixtureDigest("defect/parallel-chains.js"),
    DIST_DEFECT_SHA,
    "the defect leg must simulate the artefact subagent-workflows committed; any edit here invalidates every claim below",
  );
  const frozen = fixtureText("defect/parallel-chains.js");
  for (const [incident, line] of Object.entries(DEFECT_LINES)) {
    assert.ok(frozen.includes(line), `the frozen target must still carry the ${incident} defect line: ${line}`);
  }
});

test("each fix leg is exactly the documented patch of the frozen defect", () => {
  const defect = fixtureText("defect/parallel-chains.js");
  const r1 = applyR1Fix(defect);
  const r2 = applyR2Fix(defect);

  assert.notEqual(r1, defect, "the R1 patch must change something");
  assert.notEqual(r2, defect, "the R2 patch must change something");
  assert.equal(r1, fixtureText("fix-r1/parallel-chains.js"), "fix-r1 must equal applyR1Fix(defect) byte for byte");
  assert.equal(r2, fixtureText("fix-r2/parallel-chains.js"), "fix-r2 must equal applyR2Fix(defect) byte for byte");

  // The hunks are pinned by size as well as by content: a third, unadvertised
  // edit to a "minimal" fix leg would show up here.
  assert.deepEqual(lineDelta(defect, r1), { removed: 3, added: 3 }, "R1 is one threading change across three lines");
  assert.deepEqual(lineDelta(defect, r2), { removed: 1, added: 9 }, "R2 is one delivery gate replacing one line, plus one terminal branch line");

  // Each leg fixes its own incident and leaves the other one alone, so a green
  // fix leg cannot be explained by "the other bug happened to be fixed too".
  assert.ok(!r1.includes(DEFECT_LINES.r1));
  assert.ok(r1.includes(DEFECT_LINES.r2), "the R1 fix must not also fix R2");
  assert.ok(!r2.includes(DEFECT_LINES.r2));
  assert.ok(r2.includes(DEFECT_LINES.r1), "the R2 fix must not also fix R1");
});

test("every leg declares the digest of the bytes it will actually simulate", () => {
  const legs: readonly { readonly leg: string; readonly target: { path: string; sha256: string }; readonly fixture: string }[] = [
    { leg: "r1 defect", target: r1Defect.target, fixture: "defect/parallel-chains.js" },
    { leg: "r1 fix", target: r1Fix.target, fixture: "fix-r1/parallel-chains.js" },
    { leg: "r2 defect", target: r2Defect.target, fixture: "defect/parallel-chains.js" },
    { leg: "r2 fix", target: r2Fix.target, fixture: "fix-r2/parallel-chains.js" },
    { leg: "r2 control", target: r2Control.target, fixture: "fix-r2/parallel-chains.js" },
  ];
  for (const entry of legs) {
    assert.equal(entry.target.path, `../fixtures/parallel-chains/${entry.fixture}`, `${entry.leg}: target.path must resolve to the committed fixture`);
    assert.equal(entry.target.sha256, fixtureDigest(entry.fixture), `${entry.leg}: declared digest must be the digest on disk`);
  }
  assert.deepEqual(r1Defect.target, r2Defect.target, "both incidents reproduce against the same frozen bytes");
});

test("the two legs of each incident differ only in target and expectation", () => {
  for (const [name, defect, fix] of [
    ["R1", r1Defect, r1Fix],
    ["R2", r2Defect, r2Fix],
  ] as const) {
    assert.deepEqual(defect.args, fix.args, `${name}: the legs must not differ in args`);
    assert.deepEqual(defect.results, fix.results, `${name}: the legs must not differ in the result table`);
    assert.deepEqual(Object.keys(defect.checks), Object.keys(fix.checks), `${name}: the legs must not differ in the check set`);
    assert.notDeepEqual(defect.target, fix.target, `${name}: the target is what must change`);
    assert.equal(defect.expect.verdict, "VIOLATION");
    assert.equal(defect.expect.failedChecks?.length, 1, `${name}: the defect leg names exactly one failure`);
    assert.equal(fix.expect.verdict, "PASS");
    assert.deepEqual(fix.expect.failedChecks ?? [], []);
  }
});

test("R1 defect leg: the retry reviewer is launched without the current worker output", async () => {
  const result = await runIncident({ scenarioFile: "r1/defect-retry-loses-context.ts", module: { default: r1Defect } });

  assert.equal(result.verdict, "VIOLATION", `checks: ${passChain(result)}`);
  assert.equal(result.expectation.matched, true, `reproduction expectation did not match: ${JSON.stringify(result.expectation)}`);
  assert.deepEqual(notPassedCheckNames(result), [R1_CHECK_NAMES.reviewerContext], "exactly one check red: the other three must keep passing");
  assert.deepEqual(result.expectation.failedChecks, [R1_CHECK_NAMES.reviewerContext]);

  // The evidence the failing check reports: the target appended the section
  // header and nothing under it.
  const task = taskOf(callOf(result.calls, `${R1_TICKET}-r2`));
  assert.equal(sectionBody(task, "--- worker 上轮交付 ---"), "", "the retry reviewer received an empty delivery section");
  assert.ok(!task.includes(R1_PAYLOAD.roundTwo), "the current worker output is absent from the retry reviewer's task");
  assert.match(checkMessage(result, R1_CHECK_NAMES.reviewerContext), new RegExp(R1_PAYLOAD.roundTwo), "the failing check names the missing payload");

  // And the workflow itself called that ticket a pass: this is a false green,
  // not a crash (the crash would be a different incident).
  const report = reportOf(result.result);
  assert.equal(report["ok"], true);
  assert.equal(summaryCount(summaryOf(report), "passed"), 1);
  assert.deepEqual(
    ticketRecords(report).map((record) => [record["ticket"], record["stage"], record["rounds"]]),
    [[`${R1_PROJECT}#${R1_TICKET}`, "pass", 2]],
  );
});

test("R1 fix leg: carrying the current output turns the same four checks green", async () => {
  const result = await runIncident({ scenarioFile: "r1/fix-retry-carries-context.ts", module: { default: r1Fix } });

  assert.equal(result.verdict, "PASS", `checks: ${passChain(result)}`);
  assert.deepEqual(notPassedCheckNames(result), []);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));

  const task = taskOf(callOf(result.calls, `${R1_TICKET}-r2`));
  assert.equal(sectionBody(task, "--- worker 上轮交付 ---"), R1_PAYLOAD.roundTwo, "the retry reviewer now receives exactly the current worker output");

  // Same launch sequence and the same public report as the defect leg: the fix
  // changed the payload, not the workflow's outcome shape.
  assert.deepEqual(callSequence(result.calls), [`${R1_TICKET}-w1@1`, `${R1_TICKET}-r1@1`, `${R1_TICKET}-w2@1`, `${R1_TICKET}-r2@1`]);
  assert.equal(summaryCount(summaryOf(reportOf(result.result)), "passed"), 1);
});

test("R2 defect leg: a PASS verdict with ticket_delivered:false is counted in summary.passed", async () => {
  const result = await runIncident({ scenarioFile: "r2/defect-undelivered-counted-as-passed.ts", module: { default: r2Defect } });

  assert.equal(result.verdict, "VIOLATION", `checks: ${passChain(result)}`);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));
  assert.deepEqual(notPassedCheckNames(result), [R2_CHECK_NAMES.notCounted], "exactly one check red: the other three must keep passing");
  assert.deepEqual(result.expectation.failedChecks, [R2_CHECK_NAMES.notCounted]);

  // The declaration the workflow ignored was in the evidence it read.
  const reviewer = childOutput(callOf(result.calls, `${R2_TICKET}-r1`));
  assert.match(reviewer.output, /VERDICT:\s*PASS/);
  assert.match(reviewer.output, /ticket_delivered:\s*false/);

  const report = reportOf(result.result);
  assert.equal(summaryCount(summaryOf(report), "passed"), 1, "the false green: the undelivered ticket is inside summary.passed");
  assert.match(checkMessage(result, R2_CHECK_NAMES.notCounted), /summary\.passed/, "the failing check names the accounting fact, not just a mismatch");
  assert.equal(report["ok"], true);
  assert.deepEqual(
    ticketRecords(report).map((record) => [record["ticket"], record["stage"], record["ok"]]),
    [[`${R2_PROJECT}#${R2_TICKET}`, "pass", true]],
  );
});

test("R2 fix leg: the undelivered ticket never reaches summary.passed", async () => {
  const result = await runIncident({ scenarioFile: "r2/fix-undelivered-not-counted.ts", module: { default: r2Fix } });

  assert.equal(result.verdict, "PASS", `checks: ${passChain(result)}`);
  assert.deepEqual(notPassedCheckNames(result), []);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));

  const report = reportOf(result.result);
  assert.equal(summaryCount(summaryOf(report), "passed"), 0, "an undelivered ticket is never counted as passed");
  assert.equal(report["ok"], false, "the run cannot report success");
  assert.deepEqual(
    ticketRecords(report).map((record) => [record["ticket"], record["stage"], record["ok"]]),
    [[`${R2_PROJECT}#${R2_TICKET}`, "undelivered", false]],
    "the ticket is recorded, by name, under the undelivered stage",
  );

  // The fix is a gate, not a crash, and it does not burn review rounds.
  assert.equal(result.execution.outcome, "completed");
  assert.deepEqual(callSequence(result.calls), [`${R2_TICKET}-w1@1`, `${R2_TICKET}-r1@1`], "terminal: no repair round was launched");
});

test("R2 positive control: the same gate still counts a declared-delivered ticket", async () => {
  const result = await runIncident({ scenarioFile: "r2/control-delivered-still-passes.ts", module: { default: r2Control } });

  assert.equal(result.verdict, "PASS", `checks: ${passChain(result)}`);
  assert.deepEqual(notPassedCheckNames(result), []);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));

  // Without this leg, "undelivered does not count as passed" would also be
  // satisfied by a gate that refuses everything - a worse bug than the incident.
  const report = reportOf(result.result);
  assert.equal(summaryCount(summaryOf(report), "passed"), 1, "a declared-delivered ticket must still be counted as passed");
  assert.equal(report["ok"], true);
  assert.deepEqual(
    ticketRecords(report).map((record) => [record["ticket"], record["stage"]]),
    [[`${R2_PROJECT}#${R2_TICKET}`, "pass"]],
  );
});
