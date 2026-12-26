import assert from "node:assert";
import type { CheckContext, ScenarioDefinition } from "../../../src/contracts/scenario.ts";

/**
 * Demo scenario for the B2 delivery fixtures (pi-workflow-simulator#20): the target
 * touches `runs.host`, which this simulator does not model.
 *
 * The expectation is UNSUPPORTED and it matches, yet the exit code stays 3: an
 * unmodelled capability never becomes a green run, and `expectationMatched` is
 * reported beside the code instead of replacing it.
 */
const scenario: ScenarioDefinition = {
  target: { path: "demo-unsupported-target.js", sha256: "f744dda8a68f86e7f9534ea9f4c816262328e368eecca4cb5d2478e14ec144f6" },
  args: {},
  results: [],
  checks: {
    "script-continued": (context: CheckContext) => {
      assert.deepEqual(context.result.value, { ok: true });
    },
  },
  expect: { verdict: "UNSUPPORTED", failedChecks: [] },
};

export default scenario;
