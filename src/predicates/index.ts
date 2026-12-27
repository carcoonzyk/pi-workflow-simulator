/**
 * Public surface of the versioned predicate registry (ticket #50).
 *
 * A3 (compilation/execution) and A4 (ReportV2/CLI) consume this barrel:
 * `compileCheckSpecs` turns authored JSON into typed checks or named issues, and
 * `PREDICATE_REGISTRY.digest()` is the value ReportV2 carries as
 * `predicateRegistryDigest`. Evaluation is *not* here: a compiled check is executed
 * by the scenario pipeline (`compileJsonChecks` -> `runChecks`), which owns the
 * failed/error split (pi-workflow-simulator#95, wave 8: the second, record-shaped
 * evaluator had no production caller and is gone).
 */
export type {
  CheckLocator,
  PredicateEvidence,
  PredicateVerdict,
} from "./types.ts";
export {
  PREDICATE_REGISTRY,
} from "./registry.ts";
export {
  compileCheckSpecs,
  type CompileIssue,
  type CompiledCheck,
} from "./compile.ts";