/**
 * Public surface of the scenario runtime (lane B0, pi-workflow-simulator#21).
 *
 * One entry point (`runScenario`) plus the types a caller needs to read its
 * result. The runner is the only module here that touches the kernel; the table,
 * control scheduler, projection, checks and verdict halves are plain data
 * transformations and are compiled under `tsconfig.strict.json`.
 */
export { runScenario, DEFAULT_WATCHDOG_MS, type RunScenarioInput, type ScenarioRunResult } from "./runner.ts";
export { SCENARIO_FAULT_CODES } from "./types.ts";
export { createResultTable } from "./table.ts";
export { prepareScenarioData } from "./data.ts";
export { createLaunchEngine, type EngineLaunch, type LaunchEngine, type LaunchEngineOptions } from "./launch-engine.ts";
export { composeVerdict, type VerdictInput } from "./verdict.ts";
export { ScenarioTableError } from "./errors.ts";
// The modelled host trailer and its exact stripper: a scenario check reads a child's
// output, so it needs the same one-source definition the launch boundary appends (#33).
export { stripHarnessTrailer } from "../kernel/index.ts";
