/**
 * Public surface of JSON scenario loading (lane A1, pi-workflow-simulator#51).
 *
 * Downstream lanes import the loader and its issue vocabulary from here; the
 * granular stages are exported as well because each one is a named refusal the
 * tests (and A5 review) exercise directly.
 */
export * from "./types.ts";
export * from "./issues.ts";
export { loadJsonScenario, type JsonScenarioLoadResult, type LoadJsonScenarioOptions } from "./load.ts";
export { type ScenarioByteSnapshot, type ScenarioSnapshotResult } from "./document.ts";
export { type ScenarioDocumentParseResult } from "./parse.ts";
export { type ScenarioProfileResult } from "./profile.ts";
export {
  clearScenarioSchemaCache,
  compileScenarioSchema,
  scenarioSchemaSha256,
  type CompiledScenarioSchema,
} from "./schema.ts";
export { scenarioSemanticIssues } from "./semantic.ts";
export { resolveScenarioCwd, type ScenarioCwdInput, type ScenarioCwdResolution } from "./cwd.ts";
export { type ScenarioIdentityInput } from "./identity.ts";
export { type LineColumn } from "./location.ts";
