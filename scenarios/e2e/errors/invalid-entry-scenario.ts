/**
 * Deliberately malformed scenario module (#23 item 3, the "result shape error" row).
 *
 * Importing this file throws: the result entry takes neither `return` nor `throw`, so
 * it could never answer a launch. The preflight refuses the module (exit 2, no
 * simulation, no verdict), which is the production truth: a shape error cannot reach
 * a run and therefore cannot be minted into a VIOLATION.
 *
 * The runner still keeps its own guard for the same defect (`invalid-entry` at the
 * table seam, the same `ScenarioTableError` path that reports `duplicate-entry` as
 * SIMULATION_ERROR); `test/e2e/simulation-errors.test.ts` pins both halves.
 */
import { defineScenario } from "../../../src/preflight/index.ts";

export default defineScenario({
  target: { path: "targets/single-launch.js", sha256: "235a22fc661b6cfbf8b757b98e1dc4782cbf551e95728bb99e50c7f5875cd66e" },
  args: { ticket: 23 },
  // Neither return nor throw: the entry can never answer a launch.
  results: [{ when: { key: "lane-a" } }],
  checks: {},
  expect: { verdict: "PASS" },
});
