/**
 * Public surface of the scenario runtime (lane B0, pi-workflow-simulator#21).
 *
 * One entry point (`runScenario`) plus the types a caller needs to read its
 * result. The runner is the only module here that touches the kernel; the table,
 * control scheduler, projection, checks and verdict halves are plain data
 * transformations and are compiled under `tsconfig.strict.json`.
 */
export { runScenario, DEFAULT_WATCHDOG_MS, type RunScenarioInput, type ScenarioRunResult } from "./runner.ts";
export { SCENARIO_FAULT_CODES, type ScenarioControlRecord, type ScenarioEvidence, type ScenarioExecution, type ScenarioExpectation, type ScenarioFault, type ScenarioFaultCode, type ScenarioRunBase } from "./types.ts";
export { createResultTable, selectorOf, type ResultTable, type TableRecord } from "./table.ts";
export { parseControlSteps, type ControlPlan, type ParsedControlStep } from "./control.ts";
export { prepareScenarioData, type ScenarioData } from "./data.ts";
export { createLaunchEngine, type EngineLaunch, type LaunchEngine, type LaunchEngineOptions } from "./launch-engine.ts";
export { projectCalls, projectResultView, partialEvidence } from "./projection.ts";
export { runChecks } from "./checks.ts";
export { compareExpectation, composeVerdict, type VerdictInput } from "./verdict.ts";
export { ScenarioTableError } from "./errors.ts";
// The modelled host trailer and its exact stripper: a scenario check reads a child's
// output, so it needs the same one-source definition the launch boundary appends (#33).
export { stripHarnessTrailer } from "../kernel/index.ts";
export type { HarnessTrailerMode } from "../kernel/index.ts";
