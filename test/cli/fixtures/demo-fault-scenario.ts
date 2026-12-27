import type { ScenarioDefinition } from "../../../src/contracts/scenario.ts";

/**
 * Demo scenario for the B2 delivery fixtures (pi-workflow-simulator#20): the target
 * launches a key the result table never describes.
 *
 * The runner catches that as an `unknown-call` fault, so the verdict is
 * SIMULATION_ERROR. The expectation names it and matches - and the exit code is
 * still 4, because a runner fault never becomes a judgement.
 */
const scenario: ScenarioDefinition = {
  target: { path: "demo-ghost-target.js", sha256: "9f70597f75d1116cdbb29f6c9fc35faffb161eebe3c7a7f474d5770538656967" },
  args: {},
  results: [],
  checks: {},
  expect: { verdict: "SIMULATION_ERROR", failedChecks: [] },
};

export default scenario;
