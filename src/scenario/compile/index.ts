/**
 * Public surface of the A3 compile layer (pi-workflow-simulator#52).
 *
 * Everything here is kernel-free: it reads bytes, validates, compiles authored
 * data into the existing `ScenarioDefinition` shape and computes the exact case
 * digest. Actually starting a run is `src/scenario/run-json-case.ts`, which binds
 * the kernel through the existing runner and is therefore outside the strict
 * program (and outside this barrel).
 */
export type {
  CompiledScenarioCase,
} from "./types.ts";
export { type ScenarioUsageIssue } from "./usage.ts";

export { compileScenarioCase, packBuildOk } from "./build.ts";

export {
  clearPackSchemaCache,
  packSchemaDigest,
} from "./pack-schema.ts";
