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
  CheckSpec,
  DispatchShapeParams,
  FieldAssertion,
  FieldExpectation,
  FieldOp,
  LaunchBeforeParams,
  LaunchCountParams,
  LaunchLifecycleParams,
  LaunchOutcomeParam,
  LaunchParamParams,
  LaunchSelectorParam,
  LaunchResultParams,
  LaunchSequenceParams,
  LaunchTaskJsonParams,
  LaunchTextParams,
  OutputBindingsParams,
  Participant,
  ParticipantRole,
  ParticipantsParams,
  PresenceParam,
  PredicateCheckRecord,
  PredicateEvidence,
  PredicateId,
  PredicateNameOf,
  PredicateParamMap,
  PredicateSpec,
  PredicateSpecOf,
  PredicateVerdict,
  ResultFieldParams,
  ReusedRawCall,
  RunExecutionParams,
  RunOutcomeParam,
} from "./types.ts";
export { FIELD_OPS, EXPECTED_OPS, LAUNCH_OUTCOMES, PARTICIPANT_ROLES, PRESENCE_VALUES, RUN_OUTCOMES } from "./types.ts";
export {
  PREDICATE_REGISTRY,
  PREDICATE_SPECS,
  PredicateRegistryError,
  createRegistry,
  type PredicateRegistry,
  type RegistryErrorCode,
  type RegistryLookup,
} from "./registry.ts";
export {
  compileCheckSpecs,
  compileChecks,
  type CompileIssue,
  type CompileIssueCode,
  type CompiledCheck,
  type CompileResult,
} from "./compile.ts";
export { CHECK_MESSAGE_LIMIT, evaluateChecks } from "./evaluate.ts";
export { canonicalJson, computeRegistryDigest, type RegistryDigestEntry } from "./digest.ts";
export { validateToSchema, type ParamIssue, type ParamIssueCode, type SchemaNode } from "./schema.ts";
export {
  assertionIssues,
  deepEqualJson,
  evaluateFieldAssertion,
  type AssertionLike,
  type FieldAssertionOutcome,
  type FieldFailureReason,
} from "./field-assertion.ts";
export { matchesWildcard, wildcardSegments } from "./wildcard.ts";
export { parseJsonPointer, resolveJsonPointer, type JsonPointerHit, type JsonPointerParse } from "./json-path.ts";
