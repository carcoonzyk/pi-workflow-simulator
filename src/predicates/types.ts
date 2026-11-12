/**
 * Contract types for the versioned predicate registry (pi-workflow-simulator#39
 * Resolution, construction ticket #50).
 *
 * A JSON scenario check is *data*: `{ id, predicate, params }` where `predicate`
 * is a full versioned identity (`launch.count@1`) and `params` is a typed value.
 * Three layers share these types and must never disagree:
 *
 * - {@link PredicateParamMap} is the compile-time contract: a TypeScript caller
 *   writing `{ predicate: "launch.count@1", params: { expected: "2" } }` does not
 *   typecheck, and neither does a missing `expected` for `op: "equals"`;
 * - each predicate's runtime `params` schema (`schema.ts`) rejects the same
 *   shapes at *compile* time when the input arrived as JSON, naming the field -
 *   an invalid check never reaches evaluation;
 * - {@link PredicateEvidence} is the whole read-only evidence a predicate may
 *   read: the actual launches, the target's result view, and the raw calls the
 *   kernel answered from reuse. No clock, no filesystem, no catalog, no kernel.
 *
 * Versioning is per predicate, not per scenario: a report identifies the
 * assertion *implementation* by `predicateRegistryDigest` (see `registry.ts`)
 * while `scenarioSha256` identifies the rule content (ticket #42).
 */
import type { CallProjection, ScenarioResultView } from "../contracts/scenario.ts";
import type { CheckStatus } from "../contracts/verdict.ts";
import type { ParamIssue, SchemaNode } from "./schema.ts";

/** The five field operations every field-shaped predicate shares (#39 Q3). */
export const FIELD_OPS = ["equals", "notEquals", "length", "exists", "absent"] as const;
export type FieldOp = (typeof FIELD_OPS)[number];

/** Ops that compare against a declared `expected` value; `length` needs a count. */
export const EXPECTED_OPS = ["equals", "notEquals", "length"] as const;
export type ExpectedOp = (typeof EXPECTED_OPS)[number];

/**
 * The expectation half of a {@link FieldAssertion}.
 *
 * A discriminated union, so "expected is required for equals" and "expected is
 * forbidden for exists/absent" are compile-time facts rather than runtime
 * surprises; the runtime schema mirrors the same two variants.
 */
export type FieldExpectation =
  | { readonly op: ExpectedOp; readonly expected: unknown }
  | { readonly op: "exists" | "absent"; readonly expected?: never };

/**
 * Unified field comparison (#39 Q3): one RFC6901 path plus one operation.
 *
 * `launch.param`, `launch.task.json` and `result.field` all embed this shape;
 * "the path is missing" is a failed check, never a TypeError.
 */
export type FieldAssertion = { readonly path: string } & FieldExpectation;

/** `{ key, occurrence }` selector; occurrence defaults to the first actual launch. */
export interface LaunchSelectorParam {
  readonly key: string;
  readonly occurrence?: number;
}

export const PARTICIPANT_ROLES = ["writer", "merger", "reader"] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

/**
 * One declaration of who may write where (#39 Q7, R6).
 *
 * The role is declared, never inferred from an agent or key name: "reviewer" is
 * not read-only and "merge" grants no write slot.
 */
export interface Participant {
  readonly key: string;
  readonly role: ParticipantRole;
  readonly agent: string;
  /** Repo-relative paths this participant may write; empty only for a reader. */
  readonly writes: readonly string[];
}

/**
 * One *raw* call the kernel answered from an earlier fingerprint-equal launch.
 *
 * Carried as evidence so "reuse is not a launch" is observable rather than
 * asserted: `launch.count` must ignore these records (#39 Q7).
 */
export interface ReusedRawCall {
  readonly callId: string;
  readonly launchCallId: string;
  readonly key: string;
  /** Occurrence of the launch that served this raw call; never a new occurrence. */
  readonly occurrence: number;
}

/** Everything a predicate may read. Nothing here can start, stop or rewrite a run. */
export interface PredicateEvidence {
  /** Actual launches in kernel open order; a reused raw call is not one of them. */
  readonly calls: readonly CallProjection[];
  /** The target script's result view (`{ outcome, value?, error? }`). */
  readonly result: ScenarioResultView;
  /** Raw calls served by reuse; may be absent when the run reused nothing. */
  readonly reuses?: readonly ReusedRawCall[];
}

/**
 * Where a failed check points. Only identity and a schema path - never a dump of
 * the evidence (a task text may be long and sensitive; #39 Q5).
 */
export interface CheckLocator {
  readonly kind: "launch" | "result" | "declaration" | "check";
  readonly key?: string;
  readonly occurrence?: number;
  /** RFC6901 path or declaration path the assertion named. */
  readonly path?: string;
  /** Index inside the check array, for registry-level faults. */
  readonly index?: number;
  /** Index of a text/JSON assertion inside the params, when it helps. */
  readonly assertion?: number;
}

/**
 * A predicate's own answer. It either holds, or names the violated mechanism -
 * a predicate never throws for missing or mismatched evidence; only an internal
 * fault of the evaluator becomes `error` (see `evaluate.ts`).
 */
export type PredicateVerdict = { readonly ok: true } | { readonly ok: false; readonly message: string; readonly locator: CheckLocator };

/** `launch.sequence`: the exact actual-launch order. */
export interface LaunchSequenceParams {
  readonly expected: readonly LaunchSelectorParam[];
}

/**
 * `launch.count`: how many *actual* launches one key (or key prefix) produced.
 *
 * `key` and `keyPrefix` are mutually exclusive; `occurrence` may only refine a
 * `key`. Omitting `occurrence` counts every occurrence of that key.
 */
export type LaunchCountParams =
  | { readonly key: string; readonly occurrence?: number; readonly keyPrefix?: never; readonly expected: number }
  | { readonly keyPrefix: string; readonly key?: never; readonly occurrence?: never; readonly expected: number };

/** `launch.param`: a FieldAssertion over one launch's raw params. */
export type LaunchParamParams = { readonly selector: LaunchSelectorParam } & FieldAssertion;

/** `launch.text`: literal and deterministic wildcard text assertions. */
export interface LaunchTextParams {
  readonly selector: LaunchSelectorParam;
  readonly source: "task" | "output";
  readonly contains?: readonly string[];
  readonly notContains?: readonly string[];
  readonly wildcards?: readonly string[];
  readonly notWildcards?: readonly string[];
}

/** `launch.task.json`: a FieldAssertion over the last marker's single-line JSON. */
export type LaunchTaskJsonParams = {
  readonly selector: LaunchSelectorParam;
  readonly marker: string;
} & FieldAssertion;

/** `result.field`: a FieldAssertion over the target's returned value. */
export type ResultFieldParams = FieldAssertion;

/** `dispatch.shape`: every launch must carry a non-empty task and no forbidden param. */
export interface DispatchShapeParams {
  readonly task: "non-empty-string";
  readonly forbidParams: readonly string[];
}

/** `output.bindings`: output paths are non-empty, absolute and unique after normalization. */
export interface OutputBindingsParams {
  readonly expected?: readonly string[];
}

/** `launch.before`: the earlier launch settled before the later one opened. */
export interface LaunchBeforeParams {
  readonly earlier: LaunchSelectorParam;
  readonly later: LaunchSelectorParam;
}

/** Shared shape of `launch.declarations` and `writes.no_overlap` (single source). */
export interface ParticipantsParams {
  readonly participants: readonly Participant[];
}

/** `exists`/`absent` over a *presence* fact (own property), never over a path inside a value. */
export const PRESENCE_VALUES = ["exists", "absent"] as const;
export type PresenceParam = (typeof PRESENCE_VALUES)[number];

/** The three lifecycle outcomes one actual launch may report (#39 comment 9661 section 2.1). */
export const LAUNCH_OUTCOMES = ["fulfilled", "pending", "rejected"] as const;
export type LaunchOutcomeParam = (typeof LAUNCH_OUTCOMES)[number];

/** The two execution outcomes the target's own result view may report (section 2.3). */
export const RUN_OUTCOMES = ["completed", "rejected"] as const;
export type RunOutcomeParam = (typeof RUN_OUTCOMES)[number];

/**
 * `launch.lifecycle@1`: the child call's own lifecycle, read from three
 * independent facts.
 *
 * `outcome` compares `call.outcome` verbatim, `settled` compares
 * `call.settledAt !== null` (never inferred from the outcome), and `result`
 * compares `Object.hasOwn(call, "result")` (never truthiness). A pending launch is
 * therefore spelled `{ outcome: "pending", settled: false, result: "absent" }` and
 * no two of the three can be derived from each other.
 */
export interface LaunchLifecycleParams {
  readonly selector: LaunchSelectorParam;
  readonly outcome: LaunchOutcomeParam;
  readonly settled: boolean;
  readonly result: PresenceParam;
}

/** `launch.result@1`: a FieldAssertion whose root is the complete child `call.result`. */
export type LaunchResultParams = { readonly selector: LaunchSelectorParam } & FieldAssertion;

/**
 * `run.execution@1`: the target's execution boundary and both presence facts.
 *
 * This is deliberately *not* a verdict: `outcome` is `ScenarioResultView.outcome`,
 * `error` and `value` are own-property facts on the same view, and none of the
 * three is inferred from the other two or from PASS/VIOLATION.
 */
export interface RunExecutionParams {
  readonly outcome: RunOutcomeParam;
  readonly error: PresenceParam;
  readonly value: PresenceParam;
}

/**
 * The compile-time params contract, keyed by full `ID@version`.
 *
 * Adding a predicate means adding an entry here: the registry array is typed as
 * a union over these keys, so a spec whose name/params pair is not in this map
 * does not typecheck.
 */
export interface PredicateParamMap {
  "launch.sequence@1": LaunchSequenceParams;
  "launch.count@1": LaunchCountParams;
  "launch.param@1": LaunchParamParams;
  "launch.text@1": LaunchTextParams;
  "launch.task.json@1": LaunchTaskJsonParams;
  "result.field@1": ResultFieldParams;
  "dispatch.shape@1": DispatchShapeParams;
  "output.bindings@1": OutputBindingsParams;
  "launch.before@1": LaunchBeforeParams;
  "launch.declarations@1": ParticipantsParams;
  "launch.lifecycle@1": LaunchLifecycleParams;
  "launch.result@1": LaunchResultParams;
  "run.execution@1": RunExecutionParams;
  "writes.no_overlap@1": ParticipantsParams;
}

export type PredicateId = keyof PredicateParamMap;

/** One check as authored: identity, versioned predicate, typed params. */
export type CheckSpec = {
  [K in PredicateId]: {
    readonly id?: string;
    readonly predicate: K;
    readonly params: PredicateParamMap[K];
  };
}[PredicateId];

/** `launch.count@1` -> `launch.count`; the version suffix is the identity, not a label. */
export type PredicateNameOf<K extends PredicateId> = K extends `${infer Name}@${string}` ? Name : never;

/**
 * One predicate's full contract: identity, params schema, params refiner, evaluator.
 *
 * Declared here rather than in `registry.ts` so a predicate module can describe
 * itself without importing the registry that imports it.
 */
export type PredicateSpecOf<K extends PredicateId> = {
  readonly name: PredicateNameOf<K>;
  readonly version: 1;
  readonly summary: string;
  /** Runtime mirror of the params type; drives compile-time refusal (`schema.ts`). */
  readonly params: SchemaNode;
  /** Coupling the schema cannot express (at-least-one matcher, path syntax, ...). */
  readonly refine?: (params: PredicateParamMap[K]) => readonly ParamIssue[];
  /** Pure function: read evidence, answer passed/failed, never mutate the run. */
  readonly evaluate: (params: PredicateParamMap[K], evidence: PredicateEvidence) => PredicateVerdict;
};

/**
 * The registry element type: a union over {@link PredicateParamMap}, so a spec
 * whose `name` does not match its `evaluate` params type does not typecheck.
 */
export type PredicateSpec = { [K in PredicateId]: PredicateSpecOf<K> }[PredicateId];

/**
 * One evaluated check, carrying the predicate identity a ReportV2 check record
 * needs (#39 Resolution section 1: `CheckRecordV2.predicate`).
 */
export interface PredicateCheckRecord {
  readonly checkId: string;
  readonly predicate: PredicateId;
  readonly status: CheckStatus;
  readonly message?: string;
  readonly locator?: CheckLocator;
}
