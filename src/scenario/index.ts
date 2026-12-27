/**
 * Public surface of the scenario runtime (lane B0, pi-workflow-simulator#21).
 *
 * One entry point (`runScenario`) plus the types a caller needs to read its
 * result. The runner is the only module here that touches the kernel; the table,
 * control scheduler, projection, checks and verdict halves are plain data
 * transformations and are compiled under `tsconfig.strict.json`.
 */
export { runScenario, type ScenarioRunResult } from "./runner.ts";

// The modelled host trailer and its exact stripper: a scenario check reads a child's
// output, so it needs the same one-source definition the launch boundary appends (#33).
