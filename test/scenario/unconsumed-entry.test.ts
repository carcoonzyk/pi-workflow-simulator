import test from "node:test";
import assert from "node:assert/strict";
import { delivered, faultCodes, scenarioHarness } from "./fixtures.ts";

/**
 * A declared result nobody asked for (pi-workflow-simulator#21 item 2, design #3).
 *
 * The table is a description of launches the scenario expects; an entry that no
 * launch consumed means the scenario is out of step with the target. That is a
 * runner fault (SIMULATION_ERROR), and it must not be masked by a passing check
 * or by the target completing normally.
 */
test("a result entry no launch consumed is a simulation error, not a quiet pass", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: 'const only = await runs.run("a", { agent: "worker", task: "single launch" });\nreturn only.output;',
      results: [
        { when: { key: "a" }, return: delivered("OUT") },
        { when: { key: "extra" }, return: delivered("NEVER ASKED") },
      ],
      checks: { "public-result": ({ result: view }) => assert.equal(view.value, "OUT") },
    });

    assert.equal(result.verdict, "SIMULATION_ERROR");
    assert.deepEqual(faultCodes(result), ["unconsumed-entry"]);
    assert.match(result.faults[0]?.message ?? "", /extra@1/u, "the fault names the entry nobody consumed");
    // The kernel itself completed: the fault comes from the runner's census, which
    // is exactly why a target-level success cannot launder it.
    assert.equal(result.kernel?.outcome, "completed");
    assert.equal(result.execution.outcome, "simulation-error");
    assert.deepEqual(
      result.checks.map((check) => [check.name, check.status]),
      [["public-result", "passed"]],
      "checks still run and are recorded; they do not override the runner fault",
    );
  } finally {
    harness.dispose();
  }
});
