/**
 * JSON scenario contract v2 data types (lane A1, pi-workflow-simulator#51).
 *
 * One envelope, two profiles (contract #38 sections 1-2). These types describe
 * the document *after* it has been accepted by `schemas/v2`; the schema files,
 * not this file, are the machine-readable truth, and the loader is the only
 * place that turns `unknown` into this shape.
 */
export const JSON_SCENARIO_CONTRACT_VERSION = 2;
export type JsonScenarioContractVersion = typeof JSON_SCENARIO_CONTRACT_VERSION;

/** draft (scenarios/drafts) and catalog (scenarios/candidates + scenarios/catalog) profiles. */
export const JSON_SCENARIO_SOURCE_KINDS = ["draft", "catalog"] as const;
export type JsonScenarioSourceKind = (typeof JSON_SCENARIO_SOURCE_KINDS)[number];

/** Logical, location-independent scenario name: `<family>/<name>` (contract #38 section 1). */
export interface JsonScenarioMeta {
  readonly family: string;
  readonly name: string;
  readonly title: string;
}

/** Untouched target script: absolute path plus the digest preflight must match. */
export interface JsonScenarioTarget {
  readonly path: string;
  readonly sha256: string;
}

/** `{ key, occurrence? }`; omission maps to occurrence 1 downstream, never at parse time. */
export interface JsonScenarioSelector {
  readonly key: string;
  readonly occurrence?: number;
}

export interface JsonThrownError {
  readonly name: string;
  readonly message: string;
}

/** Fault is a label only; it never classifies the simulated result. */
export interface JsonScenarioFault {
  readonly kind: string;
}

/** Exactly one of `return` / `throw` answers a selector. */
export interface JsonResultEntry {
  readonly when: JsonScenarioSelector;
  readonly return?: unknown;
  readonly throw?: JsonThrownError;
  readonly fault?: JsonScenarioFault;
}

/** JSON check: a registered predicate id plus its typed parameters (owned by lane A2). */
export interface JsonScenarioCheck {
  readonly name: string;
  readonly predicate: string;
  readonly with?: Readonly<Record<string, unknown>>;
}

export interface JsonScenarioExpectation {
  readonly verdict: "PASS" | "VIOLATION" | "SIMULATION_ERROR" | "UNSUPPORTED";
  readonly failedChecks?: readonly string[];
}

export interface JsonScenarioContext {
  readonly cwd?: string;
}

export interface JsonControlStep {
  readonly afterStarted?: readonly JsonScenarioSelector[];
  readonly resolve?: JsonScenarioSelector;
  readonly timeout?: true;
  readonly stop?: string;
}

export interface JsonScenarioIncidentSource {
  readonly kind: "incident";
  readonly issues?: readonly string[];
  readonly runId?: string;
  readonly note?: string;
}

export interface JsonScenarioSyntheticSource {
  readonly kind: "synthetic";
  readonly rationale: string;
}

export type JsonScenarioSource = JsonScenarioIncidentSource | JsonScenarioSyntheticSource;

/** One rerunnable defect/mutation witness; `report` is this run's evidence only. */
export interface JsonTeethControl {
  readonly kind: "defect-reproduction" | "mutation";
  readonly scenario: string;
  readonly report: string;
  readonly failedChecks: readonly string[];
}

export interface JsonScenarioTeeth {
  readonly controls: readonly JsonTeethControl[];
}

/** External review comment pointer; never a self-reported verdict. */
export interface JsonScenarioReviewRef {
  readonly issue: string;
  readonly comment: number;
}

/** The v2 envelope accepted by one of the two profiles. */
export interface JsonScenarioDocumentV2 {
  readonly contractVersion: JsonScenarioContractVersion;
  readonly meta: JsonScenarioMeta;
  readonly target: JsonScenarioTarget;
  readonly args: Readonly<Record<string, unknown>>;
  readonly results: readonly JsonResultEntry[];
  readonly checks: readonly JsonScenarioCheck[];
  readonly expect: JsonScenarioExpectation;
  readonly context?: JsonScenarioContext;
  readonly controls?: readonly JsonControlStep[];
  readonly source?: JsonScenarioSource;
  readonly teeth?: JsonScenarioTeeth;
  readonly reviewRef?: JsonScenarioReviewRef;
}

/**
 * Scenario Identity (pi-workflow-simulator#42 section 1): the five facts a report
 * may quote. `path` is the realpath, `sha256` is the content identity and
 * `reference` is the logical identity derived from validated meta. There is no
 * self-reported revision or catalog version: the content sha is the revision.
 */
export interface JsonScenarioIdentityV2 {
  readonly path: string;
  readonly contractVersion: JsonScenarioContractVersion;
  readonly sha256: string;
  readonly sourceKind: JsonScenarioSourceKind;
  readonly reference: string;
}

/** One loaded scenario: identity plus the accepted document and its exact bytes. */
export interface LoadedJsonScenario {
  readonly identity: JsonScenarioIdentityV2;
  readonly document: JsonScenarioDocumentV2;
  /** The single byte snapshot; memory only, never serialized into a report. */
  readonly bytes: Uint8Array;
}
