/**
 * ReportV2 contract (lane A4, pi-workflow-simulator#53; identity #42 section 3).
 *
 * ReportV2 is ReportV1's shape with three facts replaced by the JSON v2 ones:
 *
 * - `reportSchemaVersion` is 2, so V1 and V2 can never be read as each other;
 * - `scenario` is the five-field {@link JsonScenarioIdentityV2} instead of the
 *   legacy `{path, contractVersion: 1}`;
 * - `preflight.scenario` carries the *same* identity object, which is what makes
 *   "the report and the preflight describe one scenario" a structural property;
 * - `runtime` adds `predicateRegistryDigest` (#39 section 1), because
 *   `scenarioSha256` identifies the rule bytes and the registry digest identifies
 *   the assertion implementation;
 * - `checks[]` adds `predicate`, the `ID@version` that actually judged the check.
 *
 * ReportV1 is *not* re-produced: since the hard cutover (pi-workflow-simulator#68) no
 * production module builds one. Its contract (`contracts/report.ts`) survives as the
 * frozen shape the retired evidence and the legacy sanitizer script are described
 * against, and the two versions never share a schema version.
 */
import type { CompatibilitySource, PreflightResult } from "../../contracts/preflight.ts";
import type { ReportArtifacts, ReportCall, ReportControl, ReportExecution, ReportExpectation } from "../../contracts/report.ts";
import type { CallProjection, CheckRecord, ScenarioTarget } from "../../contracts/scenario.ts";
import type { SimulationVerdict } from "../../contracts/verdict.ts";
import type { TraceRawCallRecord } from "../../kernel/trace.ts";
import type { CompiledCheckIdentity } from "../../scenario/compile/types.ts";
import type { JsonScenarioDocumentV2, JsonScenarioIdentityV2 } from "../../scenario/json/types.ts";
import type { PredicateId } from "../../predicates/types.ts";
import type { ScenarioControlRecord, ScenarioExecution, ScenarioExpectation } from "../../scenario/types.ts";
import type { ReportLayoutV2 } from "./layout.ts";

/** Runtime identity for a JSON run: the simulator plus the assertion implementation. */
export interface ReportRuntimeV2 {
  readonly name: string;
  readonly version: string;
  readonly compatibilitySource: CompatibilitySource;
  /** #39 section 1: 64-hex digest over identities, params schemas and implementations. */
  readonly predicateRegistryDigest: string;
}

/** One check record; `predicate` is the `ID@version` that judged it. */
export interface ReportCheckV2 {
  readonly name: string;
  readonly predicate: PredicateId;
  readonly status: CheckRecord["status"];
  readonly message?: string;
}

/**
 * Preflight for a JSON run: the same evidence as {@link PreflightResult}, with the
 * scenario half replaced by the v2 identity. Nothing else changes, which is why the
 * V1 validator still guards every shared field (see `preflight.ts`).
 *
 * Module-internal since pi-workflow-simulator#95: deleting the standalone preflight
 * conversion (its only importer) left this alias with exactly one reader, the
 * `ReportV2` field below, so the export was a second name for a fact nobody imports.
 */
type PreflightResultV2 = Omit<PreflightResult, "scenario"> & {
  readonly scenario: JsonScenarioIdentityV2;
};

export interface ReportV2 {
  readonly reportSchemaVersion: 2;
  readonly scenario: JsonScenarioIdentityV2;
  readonly target: ScenarioTarget;
  readonly runtime: ReportRuntimeV2;
  readonly preflight: PreflightResultV2;
  readonly calls: readonly ReportCall[];
  readonly controls: readonly ReportControl[];
  readonly checks: readonly ReportCheckV2[];
  readonly execution: ReportExecution;
  readonly verdict: SimulationVerdict;
  readonly expectation: ReportExpectation;
  readonly artifacts: ReportArtifacts;
}

/**
 * Everything one JSON run hands the builder.
 *
 * Deliberately *not* the kernel's `ScenarioRunResult`: naming that type here would
 * pull the vendored kernel into the strict program through a type-only edge, and
 * this module is kernel-free. The fields below are the same evidence, named one by
 * one.
 */
export interface ReportInputV2 {
  readonly identity: JsonScenarioIdentityV2;
  /** The validated document the identity was derived from (meta.reference is re-checked). */
  readonly document: JsonScenarioDocumentV2;
  /** Authored identities of the compiled checks, so `checks[].predicate` can be filled. */
  readonly checkIdentities: readonly CompiledCheckIdentity[];
  readonly preflight: PreflightResult;
  readonly target: ScenarioTarget;
  readonly layout: ReportLayoutV2;
  readonly calls: readonly CallProjection[];
  readonly rawCalls: readonly TraceRawCallRecord[];
  readonly controls: readonly ScenarioControlRecord[];
  readonly checks: readonly CheckRecord[];
  readonly execution: ScenarioExecution;
  readonly verdict: SimulationVerdict;
  readonly expectation: ScenarioExpectation;
}
