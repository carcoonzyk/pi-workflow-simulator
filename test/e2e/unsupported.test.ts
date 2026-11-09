import test from "node:test";
import assert from "node:assert/strict";
import { UNSUPPORTED_CHECK_NAME } from "../../scenarios/e2e/unsupported/definition.ts";
import { runLeg } from "./harness.ts";
import { UNSUPPORTED_LEGS } from "./registry.ts";

/**
 * The UNSUPPORTED surface (pi-workflow-simulator#23 item 2; design #4 section 1).
 *
 * Every leg touches one unmodelled capability, catches the refusal and claims
 * success. The verdict must stay UNSUPPORTED - a script's catch is not evidence - and
 * the report's capability ledger must name the exact surface that was touched, so a
 * blanket "something was unsupported" cannot pass for a precise refusal.
 */
test("every unmodelled surface stays UNSUPPORTED after the script catches it", async () => {
  for (const leg of UNSUPPORTED_LEGS) {
    const result = await runLeg(leg.file, leg.definition);

    assert.equal(result.verdict, "UNSUPPORTED", `${leg.id}: the caught refusal cannot be laundered into a verdict`);
    assert.notEqual(result.verdict, "PASS", `${leg.id}: a script's own success claim is not a verdict`);
    assert.notEqual(result.verdict, "VIOLATION", `${leg.id}: an unmodelled capability is not a behavioural violation`);
    assert.equal(result.execution.outcome, "unsupported", `${leg.id}: the execution boundary records the gap`);
    assert.deepEqual(result.faults, [], `${leg.id}: an unmodelled capability is a capability fact, not a runner fault`);
    assert.equal(result.expectation.matched, true, `${leg.id}: the scenario predicts the refusal`);

    assert.ok(result.kernel !== null, `${leg.id}: the kernel ran`);
    assert.deepEqual(
      result.kernel.unsupported.map((capability) => [capability.feature, capability.operation]),
      leg.spec.capabilities.map((capability) => [capability.feature, capability.operation]),
      `${leg.id}: the ledger names the exact surface and operation`,
    );
    for (const capability of result.kernel.unsupported) {
      assert.ok(capability.reason.trim() !== "", `${leg.id}: ${capability.feature} carries a reason a reader can act on`);
    }

    assert.deepEqual(
      result.checks.map((check) => [check.name, check.status]),
      [[UNSUPPORTED_CHECK_NAME, "passed"]],
      `${leg.id}: the check that proves the catch really passed`,
    );
  }
});

test("the lane leg keeps its stage launch visible while the lane surface is refused", async () => {
  const leg = UNSUPPORTED_LEGS.find((entry) => entry.id === "runs.lanes");
  assert.ok(leg !== undefined);
  const result = await runLeg(leg.file, leg.definition);
  assert.deepEqual(
    result.calls.map((call) => [call.key, call.occurrence, call.outcome]),
    [["lane-a.s1", 1, "fulfilled"]],
    "the lane's child is an ordinary actual launch, not a hidden one",
  );
});

test("real Git / OneDev / file verification without an adapter never becomes evidence", async () => {
  const leg = UNSUPPORTED_LEGS.find((entry) => entry.id === "real-facts");
  assert.ok(leg !== undefined);
  const result = await runLeg(leg.file, leg.definition);

  // No fake launch and no fake host: the simulator answered none of the three
  // questions, so the workflow's "VERIFIED" claim has nothing behind it.
  assert.deepEqual(result.calls, [], "no fake launch was fabricated to stand in for a real fact check");
  assert.deepEqual(result.controls, []);
  const claims = result.result.value;
  assert.deepEqual(claims, {
    surface: "real-facts",
    attempts: ["runs.host('git'):caught", "runs.host('onedev'):caught", "runs.host('fs'):caught"],
    claims: { git: "UNSUPPORTED", onedev: "UNSUPPORTED", fs: "UNSUPPORTED" },
    claim: "VERIFIED",
  });
  assert.equal(result.verdict, "UNSUPPORTED");
});
