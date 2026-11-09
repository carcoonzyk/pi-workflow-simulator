import assert from "node:assert";
import type { CheckContext, ScenarioDefinition } from "../../../src/contracts/scenario.ts";

/**
 * Demo scenario for the B2 delivery fixtures (pi-workflow-simulator#20): the
 * reviewer is asked to review the ticket without the current worker output.
 *
 * The author expected the invariant to hold, so the run completes as a VIOLATION
 * that does *not* match its expectation: exit code 1. A precise reproduction of a
 * known-defective target would instead expect the VIOLATION and exit 0.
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
  expect: { verdict: "PASS", failedChecks: [] },
};

export default scenario;
