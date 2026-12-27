import test from "node:test";
import assert from "node:assert/strict";
import { delivered, faultCodes, scenarioHarness } from "./fixtures.ts";

/**
 * A controlled launch the scenario never settles (pi-workflow-simulator#21 item 2,
 * design #3 section 3 / #4 section 3).
 *
 * `hold` is referenced by a control step, so it never completes on its own. The
 * run ends because the other launch rejects; the pending launch must stay
 * pending - not upgraded to success, not downgraded to failure - and the leftover
 * pending work must be reported as SIMULATION_ERROR rather than ignored.
 */
const SCRIPT = [
  'const hold = runs.run("hold", { agent: "worker", task: "hold this one" });',
  "hold.ok;",
  'const fail = await runs.run("fail", { agent: "worker", task: "this one rejects" });',
  "return fail.output;",
].join("\n");

test("a controlled launch left pending at the end is a simulation error", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: SCRIPT,
      results: [
        { when: { key: "hold" }, return: delivered("HELD") },
        { when: { key: "fail" }, throw: { name: "Error", message: "child exploded" } },
      ],
      // `hold` is controlled (an afterStarted target) and never resolved; `fail`
      // is resolved by the step, which is what ends the run.
      controls: [{ afterStarted: [{ key: "hold" }], resolve: { key: "fail" } }],
    });

    assert.equal(result.verdict, "SIMULATION_ERROR");
    assert.deepEqual(faultCodes(result), ["unaccounted-pending"]);
    assert.match(result.faults[0]?.message ?? "", /hold@1/u);
    const hold = result.calls.find((call) => call.key === "hold");
    const fail = result.calls.find((call) => call.key === "fail");
    assert.ok(hold && fail);
    assert.deepEqual([hold.key, hold.outcome, hold.settledAt], ["hold", "pending", null], "pending keeps a null settlement event");
    assert.equal(fail.outcome, "rejected");
    assert.equal(typeof fail.settledAt, "number");
    assert.ok((fail.settledAt ?? 0) > fail.openedAt, "the step settled the launch after it opened");
    assert.equal(result.execution.partial, true, "settled and pending work coexist");
    assert.equal(result.execution.outcome, "simulation-error");
  } finally {
    harness.dispose();
  }
});
