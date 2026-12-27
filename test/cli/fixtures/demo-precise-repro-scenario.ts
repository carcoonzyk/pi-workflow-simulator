import assert from "node:assert";
import type { CheckContext, ScenarioDefinition } from "../../../src/contracts/scenario.ts";

/**
 * Precise reproduction fixture (pi-workflow-simulator#20 item 2, design #7 section 4).
 *
 * The same defective target as `demo-violation-scenario.ts`, but the author knows
 * the defect and *expects* it: the run must still be a VIOLATION, and because that
 * is exactly what the scenario predicted, the CLI exits 0 with
 * `outcomeCategory: "expectation-matched"`. A regression that treated "VIOLATION
 * with a matched expectation" as a failure would turn evidence of a reproduced
 * defect into an exit 1, which is the one row #7 section 4 calls out by hand.
 */
const scenario: ScenarioDefinition = {
  target: { path: "demo-retry-target.js", sha256: "249a2b03cff153359098e2ac5e753280ffbd7e67fcccb077ccde5a01363ad58b" },
  args: { ticket: 104 },
  results: [
    { when: { key: "104-w1", occurrence: 1 }, return: { ok: true, output: "WORKER_DELIVERY" } },
    { when: { key: "104-r1", occurrence: 1 }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    "public-result": (context: CheckContext) => {
      assert.deepEqual(context.result.value, { ok: true, worker: "WORKER_DELIVERY", review: "VERDICT: PASS" });
    },
    "retry-carries-current-worker-output": (context: CheckContext) => {
      const reviewer = context.calls.find((call) => call.key === "104-r1");
      assert.ok(reviewer, "the reviewer launch must have happened");
      assert.match(String(reviewer.params.task ?? ""), /WORKER_DELIVERY/);
    },
  },
  expect: { verdict: "VIOLATION", failedChecks: ["retry-carries-current-worker-output"] },
};

export default scenario;
