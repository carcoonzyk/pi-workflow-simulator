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
  CaseCompileInput,
  CompiledCheckIdentity,
  CompiledScenarioCase,
  JsonScenarioPackCase,
  JsonScenarioPackMeta,
  PackCaseOutcome,
  ScenarioCompileOutcome,
  ScenarioPackBuild,
  ScenarioPackBuildOutcome,
} from "./types.ts";
export { SCENARIO_USAGE_CODES, scenarioUsage, type ScenarioUsageCode, type ScenarioUsageIssue } from "./usage.ts";
export {
  PACK_REFERENCE_PATTERN,
  SCENARIO_OR_CASE_REFERENCE_PATTERN,
  SCENARIO_REFERENCE_PATTERN,
  packCaseName,
  packCaseReference,
  parseCaseReference,
  type CaseReferenceParse,
  type ParsedCaseReference,
} from "./reference.ts";
export {
  documentKindOf,
  selectScenarioCase,
  type CaseSelection,
  type CaseSelectionInput,
  type ScenarioDocumentKind,
} from "./selection.ts";
export { compileJsonChecks, checkParamsOf, type CompiledJsonChecks, type JsonCheckCompileResult } from "./checks.ts";
export { exactCaseDigest } from "./digest.ts";
export { compileCaseDocument, type CaseCompileResult } from "./case.ts";
export { buildScenarioPack, compileScenarioCase, packBuildOk, type CompileScenarioCaseInput } from "./build.ts";
export {
  loadJsonScenarioPack,
  packCaseNames,
  packDocumentIssues,
  type LoadedJsonPack,
  type PackLoadResult,
} from "./pack.ts";
export {
  clearPackSchemaCache,
  packSchemaDigest,
  validatePackCaseAgainstProfile,
  validatePackDocumentAgainstProfile,
} from "./pack-schema.ts";
