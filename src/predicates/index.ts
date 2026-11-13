/**
 * Public surface of the versioned predicate registry (ticket #50).
 *
 * A3 (compilation/execution) and A4 (ReportV2/CLI) consume this barrel:
 * `compileCheckSpecs` turns authored JSON into typed checks or named issues,
 * `evaluateChecks` answers one record per check, and `PREDICATE_REGISTRY.digest()`
 * is the value ReportV2 carries as `predicateRegistryDigest`.
 *
 * Nothing else in the repository imports these modules yet, on purpose: the
 * registry owns its contract, and the integration ticket wires it in.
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
  compileChecks,
  type CompileIssue,
  type CompiledCheck,
} from "./compile.ts";
export { evaluateChecks } from "./evaluate.ts";
