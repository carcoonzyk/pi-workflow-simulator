import test from "node:test";
import assert from "node:assert/strict";
import { applyR3Fix } from "../../scenarios/fixtures/truncation/patches.ts";
import {
  R3_ARGS,
  R3_CHECK_NAMES,
  R3_CONTINUATION,
  R3_RUN_ID,
  R3_TIMEOUT_ERROR,
  R3_TRUNCATION_ERROR,
} from "../../scenarios/r3/definition.ts";
import r3Defect from "../../scenarios/r3/defect-truncation-burns-round.ts";
import r3Fix from "../../scenarios/r3/fix-truncation-is-infra.ts";
import r3Control from "../../scenarios/r3/control-timeout-already-infra.ts";
import type { ResultEntry } from "../../src/contracts/scenario.ts";
import type { ScenarioRunResult } from "../../src/scenario/index.ts";
import { callOf, reportOf, taskOf, ticketRecords } from "../../scenarios/shared/evidence.ts";
import {
  PARALLEL_CHAINS_AGENTS,
  checkMessage,
  fixtureDigest,
  fixtureText,
  lineDelta,
  notPassedCheckNames,
  runIncident,
} from "./r3-r4-harness.ts";

/**
 * R3 evidence: "an upstream truncation must not spend a business round"
 * (lane B4, pi-workflow-simulator#19; incident subagent-workflows#20 / corpus B-1).
 *
 * Shape of the legs (design #6 section 3, R3 row):
 *
 * - the **defect leg** simulates the frozen `dist/parallel-chains.js` bytes and must
 *   be VIOLATION with *exactly one* failed check - the budget one;
 * - the **fix leg** simulates the documented `INFRA_RE` patch over those bytes and
 *   must be PASS;
 * - the **control leg** runs the *defect* target against the already-covered class
 *   (`timed out`), and must be PASS: without it, the defect red could be blamed on a
 *   broken injection channel instead of the missing signature.
 */

/** The frozen target this incident shares with R1/R2 (see fixtures/truncation/SOURCE.md). */
const FROZEN_TARGET = "fixtures/parallel-chains/defect/parallel-chains.js";
const FROZEN_SHA = "e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3";
const FIX_TARGET = "fixtures/truncation/fix/parallel-chains.js";
const FIX_SHA = "b277e08eb5f2f9b5d9303319301fa5e9bd5b6adc6b758b6d61c15ad1bdcb1708";

/** The frozen defect line, verbatim: 13 environment signatures, no truncation family. */
const DEFECT_INFRA_LINE =
  "const INFRA_RE = /aborted|provider returned error|stall|timed?\\s*out|timeout|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed|overloaded|rate limit|\\b429\\b|\\b50[234]\\b/i;";

/** Lines #20's boundary says must not move ("只动错误分类"): the ceilings, not the classifier. */
const OUT_OF_SCOPE_LINES = [
  "const PASS_RE = /VERDICT\\s*[:：]\\s*(?:\\*\\*|__|`)?\\s*PASS/i;",
  "    if (isInfra(r) && k < 2) return grade(t, round, w, k + 1);",
  "    if (isInfra(w) && w && w.runId) {",
];

/** The injected fault entry of a leg (index access is `| undefined` under noUncheckedIndexedAccess). */
function injectedFault(definition: { readonly results: readonly ResultEntry[] }): ResultEntry {
  const [first] = definition.results;
  assert.ok(first !== undefined, "the first table entry must be the injected fault");
  return first;
}

function failures(result: ScenarioRunResult): string {
  return JSON.stringify(result.checks.filter((check) => check.status !== "passed"));
}

test("R3: the defect leg simulates the frozen artefact, and the fix leg is the documented patch", () => {
  const frozen = fixtureText(FROZEN_TARGET);
  assert.equal(fixtureDigest(FROZEN_TARGET), FROZEN_SHA, "the frozen bytes must still be subagent-workflows' committed dist artefact");
  assert.equal(frozen.split(DEFECT_INFRA_LINE).length, 2, "the frozen target must still carry the 13-item INFRA_RE exactly once");

  const fixed = fixtureText(FIX_TARGET);
  assert.equal(fixtureDigest(FIX_TARGET), FIX_SHA, "the fix leg must simulate the committed fix file");
  assert.equal(applyR3Fix(frozen), fixed, "fix/parallel-chains.js must equal applyR3Fix(the frozen defect) byte for byte");
  assert.notEqual(fixed, frozen, "the R3 patch must change something");
  assert.deepEqual(lineDelta(frozen, fixed), { removed: 1, added: 2 }, "R3 is one vocabulary line replaced by one comment plus the extended line");

  // The patch is classification-only: the retry ceilings and PASS_RE are #20's
  // explicit out-of-scope lines, so a 'fix' that loosened them would be caught here.
  for (const line of OUT_OF_SCOPE_LINES) assert.ok(fixed.includes(line), `the R3 fix must not touch this line: ${line}`);
  for (const signature of ["truncated", "no finish event", "stream (?:closed|ended)"]) {
    assert.ok(fixed.includes(signature), `the fixed vocabulary must carry the truncation signature ${signature}`);
  }
});

test("R3: every leg declares the digest of the bytes it will actually simulate", () => {
  const legs = [
    { leg: "r3 defect", target: r3Defect.target, path: `../${FROZEN_TARGET}`, sha: FROZEN_SHA },
    { leg: "r3 fix", target: r3Fix.target, path: `../${FIX_TARGET}`, sha: FIX_SHA },
    { leg: "r3 control", target: r3Control.target, path: `../${FROZEN_TARGET}`, sha: FROZEN_SHA },
  ] as const;
  for (const entry of legs) {
    assert.equal(entry.target.path, entry.path, `${entry.leg}: target.path must resolve to the committed fixture`);
    assert.equal(entry.target.sha256, entry.sha, `${entry.leg}: declared digest must be the digest on disk`);
    assert.equal(entry.target.sha256, fixtureDigest(entry.path.replace("../", "")), `${entry.leg}: digest must match the bytes`);
  }
  assert.deepEqual(r3Defect.target, r3Control.target, "the control isolates the *signature*, so it must run the defect target");
});

test("R3: the legs share args, checks and the injected fault; only the continuation differs", () => {
  for (const leg of [r3Defect, r3Fix, r3Control]) {
    assert.deepEqual(leg.args, R3_ARGS, "the legs must not differ in args");
    assert.deepEqual(Object.keys(leg.checks), Object.keys(r3Defect.checks), "the legs must not differ in the check set");
  }

  // Same interrupted launch, byte for byte: the fault is an input, not a variable.
  assert.deepEqual(injectedFault(r3Defect), injectedFault(r3Fix), "the injected fault must be identical across the defect and fix legs");
  assert.deepEqual(injectedFault(r3Defect), { when: { key: "440-w1" }, return: { ok: false, runId: R3_RUN_ID, error: R3_TRUNCATION_ERROR } });
  assert.deepEqual(r3Defect.results.slice(1), R3_CONTINUATION.business, "the defect's continuation is the business round it really spends");
  assert.deepEqual(r3Fix.results.slice(1), R3_CONTINUATION.infra, "the fix's continuation is the infra re-dispatch");

  // The two continuations are disjoint key sets: each leg describes only the
  // launches its own target makes (an unconsumed entry is a runner fault).
  const keysOf = (entries: readonly { when: { key: string } }[]) => entries.map((entry) => entry.when.key).sort();
  assert.deepEqual(keysOf(R3_CONTINUATION.business), ["440-r2", "440-w2"]);
  assert.deepEqual(keysOf(R3_CONTINUATION.infra), ["440-r1", "resume-440-r1"]);

  // The control differs from the fix in exactly one thing: which fault was injected.
  assert.equal(injectedFault(r3Control).when.key, injectedFault(r3Fix).when.key);
  assert.notDeepEqual(injectedFault(r3Control), injectedFault(r3Fix));
  assert.ok(JSON.stringify(injectedFault(r3Control)).includes(R3_TIMEOUT_ERROR), "the control injects the already-covered class");
  assert.deepEqual(r3Control.results.slice(1), r3Fix.results.slice(1), "the control reuses the infra continuation");

  assert.equal(r3Defect.expect.verdict, "VIOLATION");
  assert.deepEqual(r3Defect.expect.failedChecks, [R3_CHECK_NAMES.budget], "the defect leg names exactly one failure");
  assert.equal(r3Fix.expect.verdict, "PASS");
  assert.deepEqual(r3Fix.expect.failedChecks ?? [], []);
  assert.equal(r3Control.expect.verdict, "PASS");
});

test("R3 defect leg: the truncation is read as a ticket failure and spends business round 2", async () => {
  const result = await runIncident({ scenarioFile: "r3/defect-truncation-burns-round.ts", module: { default: r3Defect }, agents: PARALLEL_CHAINS_AGENTS });

  assert.equal(result.verdict, "VIOLATION", `checks: ${failures(result)}`);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));
  assert.deepEqual(notPassedCheckNames(result), [R3_CHECK_NAMES.budget], "exactly one check red: the other three must keep passing");
  assert.deepEqual(result.expectation.failedChecks, [R3_CHECK_NAMES.budget]);

  // The evidence the failing check names: the workflow relaunched the *worker*
  // under round 2 instead of re-dispatching the interrupted run.
  assert.deepEqual(
    result.calls.map((call) => `${call.key}@${call.occurrence}`),
    ["440-w1@1", "440-w2@1", "440-r2@1"],
    "the defect spends round 2 on an environment fault",
  );
  assert.equal(
    taskOf(callOf(result.calls, "440-w2")).includes(R3_TRUNCATION_ERROR),
    true,
    "the business retry hands the provider error to the worker as if it were a review finding",
  );
  const message = checkMessage(result, R3_CHECK_NAMES.budget);
  assert.match(message, /440-w2/, "the failing check names the launch that spent the round");
  assert.match(message, /truncated/, "the failing check quotes the fault it is talking about");

  // And the workflow called the ticket a pass: a silent budget leak, not a crash.
  const [record] = ticketRecords(reportOf(result.result));
  assert.deepEqual([record?.["stage"], record?.["rounds"]], ["pass", 2], "the report records two spent rounds");
});

test("R3 fix leg: the same fault now re-dispatches the same round and burns nothing", async () => {
  const result = await runIncident({ scenarioFile: "r3/fix-truncation-is-infra.ts", module: { default: r3Fix }, agents: PARALLEL_CHAINS_AGENTS });

  assert.equal(result.verdict, "PASS", `checks: ${failures(result)}`);
  assert.deepEqual(notPassedCheckNames(result), []);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));

  assert.deepEqual(
    result.calls.map((call) => `${call.key}@${call.occurrence}`),
    ["440-w1@1", "resume-440-r1@1", "440-r1@1"],
    "the fault is re-dispatched under a resume key, and the review still happens on round 1",
  );
  const redispatch = callOf(result.calls, "resume-440-r1");
  assert.equal(redispatch.params["resume"], R3_RUN_ID, "the re-dispatch resumes the interrupted run, not a fresh task");
  assert.match(taskOf(redispatch), /基础设施故障/, "the re-dispatch tells the child it was an infrastructure fault");
  assert.ok(taskOf(redispatch).includes(R3_TRUNCATION_ERROR), "it carries the real error text");

  const [record] = ticketRecords(reportOf(result.result));
  assert.deepEqual([record?.["stage"], record?.["rounds"]], ["pass", 1], "one round, not two");
});

test("R3 positive control: the defect target already handles the timeout class", async () => {
  const result = await runIncident({ scenarioFile: "r3/control-timeout-already-infra.ts", module: { default: r3Control }, agents: PARALLEL_CHAINS_AGENTS });

  assert.equal(result.verdict, "PASS", `checks: ${failures(result)}`);
  assert.deepEqual(notPassedCheckNames(result), []);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));

  // Same target, same channel, same resume path - only the *class* differs. So the
  // defect leg's red is the missing truncation signature, not a broken harness.
  assert.deepEqual(r3Control.target, r3Defect.target);
  assert.deepEqual(
    result.calls.map((call) => `${call.key}@${call.occurrence}`),
    ["440-w1@1", "resume-440-r1@1", "440-r1@1"],
  );
  const [record] = ticketRecords(reportOf(result.result));
  assert.deepEqual([record?.["stage"], record?.["rounds"]], ["pass", 1], "the timeout class never spends a business round");
});
