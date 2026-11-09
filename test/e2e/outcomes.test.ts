import test from "node:test";
import assert from "node:assert/strict";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import { isRecord } from "../../src/contracts/primitives.ts";
import { OK_FALSE_ERROR, OUTCOME_CHECK_NAMES } from "../../scenarios/e2e/outcomes/definition.ts";
import { runLeg } from "./harness.ts";
import { OUTCOME_LEGS } from "./registry.ts";

/**
 * "A failed target is not a violation" (pi-workflow-simulator#23 item 1).
 *
 * The three shapes design #4 section 4 separates are exercised as three real scenario
 * modules, each expecting PASS. A verdict composed from "did the script succeed?"
 * would have to report VIOLATION for all three, so this suite is the load-bearing
 * evidence for the outcome/verdict split.
 */
interface Expectation {
  readonly id: string;
  readonly boundary: "completed" | "rejected";
  readonly checks: readonly string[];
}

const EXPECTATIONS: readonly Expectation[] = [
  { id: "ok-false", boundary: "completed", checks: [OUTCOME_CHECK_NAMES.childLaunched, OUTCOME_CHECK_NAMES.okFalseCompleted] },
  { id: "throws", boundary: "rejected", checks: [OUTCOME_CHECK_NAMES.thrownRejected] },
  { id: "timeout", boundary: "rejected", checks: [OUTCOME_CHECK_NAMES.timeoutRejected, OUTCOME_CHECK_NAMES.timeoutPending] },
];

test("ok:false, throw and timeout each keep their own boundary and are never a VIOLATION by themselves", async () => {
  for (const expected of EXPECTATIONS) {
    const leg = OUTCOME_LEGS.find((entry) => entry.id === expected.id);
    assert.ok(leg !== undefined, `no outcome leg registered for '${expected.id}'`);
    const result = await runLeg(leg.file, leg.definition);

    assert.equal(result.execution.outcome, expected.boundary, `${expected.id}: the execution boundary`);
    assert.equal(result.expectation.expectedVerdict, "PASS");
    assert.equal(result.verdict, "PASS", `${expected.id}: a scenario that asserts the boundary passes`);
    assert.notEqual(result.verdict, "VIOLATION", `${expected.id}: the target's end state must not decide the verdict`);
    assert.equal(result.expectation.matched, true);
    assert.deepEqual(result.faults, [], "none of the three shapes is a runner fault");
    assert.deepEqual(
      result.checks.map((check) => [check.name, check.status]),
      expected.checks.map((name) => [name, "passed"]),
      `${expected.id}: every declared check really ran`,
    );
  }
});

test("the completed run keeps the target's own { ok: false, error } shape verbatim", async () => {
  const leg = OUTCOME_LEGS.find((entry) => entry.id === "ok-false");
  assert.ok(leg !== undefined);
  const result = await runLeg(leg.file, leg.definition);
  const value = result.result.value;
  assert.ok(isRecord(value), `the target returned no record, saw ${typeof value}`);
  assert.equal(value["ok"], false);
  assert.equal(value["error"], OK_FALSE_ERROR);
  assert.equal(value["delivered"], "E2E_OUTCOME_DELIVERED");
  assert.equal(Object.hasOwn(result.result, "error"), false);
});

test("the rejected run keeps the thrown error, and the timed-out run keeps a pending launch", async () => {
  const thrown = OUTCOME_LEGS.find((entry) => entry.id === "throws");
  const timedOut = OUTCOME_LEGS.find((entry) => entry.id === "timeout");
  assert.ok(thrown !== undefined && timedOut !== undefined);

  const thrownResult = await runLeg(thrown.file, thrown.definition);
  assert.match(thrownResult.result.error?.message ?? "", /the workflow rejected the change/u);
  assert.equal(Object.hasOwn(thrownResult.result, "value"), false);

  const timedOutResult = await runLeg(timedOut.file, timedOut.definition);
  assert.match(timedOutResult.result.error?.message ?? "", /Scenario timeout fired by controls\[0\]/u);
  assert.deepEqual(
    timedOutResult.calls.map((call) => [call.key, call.outcome, call.settledAt]),
    [["lane-a", "pending", null]],
    "the launch the timeout interrupted stays pending, with no invented settlement",
  );
});

test("the same completed ok:false run is a VIOLATION the moment a check says so", async () => {
  // Negative control for the other direction: the verdict really comes from the
  // checks. If the runner hard-coded "completed -> PASS", this leg would stay green.
  const leg = OUTCOME_LEGS.find((entry) => entry.id === "ok-false");
  assert.ok(leg !== undefined);
  const failing: ScenarioDefinition = {
    ...leg.definition,
    checks: {
      "deliberately-failing": () => {
        assert.fail("this check is wrong on purpose: the run must be judged by checks, not by its end state");
      },
    },
    expect: { verdict: "VIOLATION", failedChecks: ["deliberately-failing"] },
  };
  const result = await runLeg(leg.file, failing);
  assert.equal(result.execution.outcome, "completed", "the boundary is unchanged");
  assert.equal(result.verdict, "VIOLATION");
  assert.deepEqual(result.checks.map((check) => [check.name, check.status]), [["deliberately-failing", "failed"]]);
  assert.equal(result.expectation.matched, true);
});
