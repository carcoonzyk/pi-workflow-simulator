/**
 * `run.execution@1`: the target's execution boundary and both presence facts
 * (#39 comment 9661 section 2.3, admitted by the W9/oracle2 ruling).
 *
 * The distinction this predicate exists for is the one that produced the measured
 * false green: `result.field { op: "absent" }` answers "no own property at this
 * path", which is true of *every* path on an empty object and therefore says
 * nothing about whether the run produced a value at all. This predicate reads the
 * three execution facts separately and never infers one from another:
 *
 * - `outcome` is `ScenarioResultView.outcome` - the execution boundary, never the
 *   Simulation Verdict and never a child launch outcome;
 * - `error` and `value` are own-property facts on the same view, so a rejected run
 *   with no `value` and a completed run with no `error` are two separate claims.
 *
 * It does not look inside the value (that stays `result.field`) and it does not
 * read `error.message` - a presence claim must not depend on message text.
 */
import type { PredicateEvidence, PredicateSpecOf, PredicateVerdict, RunExecutionParams } from "../types.ts";
import { PRESENCE_VALUES, RUN_OUTCOMES } from "../types.ts";
import type { SchemaNode } from "../schema.ts";

const RUN_EXECUTION_SCHEMA: SchemaNode = {
  kind: "object",
  properties: {
    outcome: { kind: "literal", allowed: [...RUN_OUTCOMES] },
    error: { kind: "literal", allowed: [...PRESENCE_VALUES] },
    value: { kind: "literal", allowed: [...PRESENCE_VALUES] },
  },
  required: ["outcome", "error", "value"],
};

export const RUN_EXECUTION_SPEC = {
  name: "run.execution",
  version: 1,
  summary: "the run reports the declared execution outcome and its own error/value presence",
  params: RUN_EXECUTION_SCHEMA,
  evaluate: (params: RunExecutionParams, evidence: PredicateEvidence): PredicateVerdict => {
    const result = evidence.result;
    const problems: string[] = [];

    if (result.outcome !== params.outcome) {
      problems.push("the run reports execution outcome '" + result.outcome + "', not the declared '" + params.outcome + "'");
    }

    const hasError = Object.hasOwn(result, "error");
    if (hasError !== (params.error === "exists")) {
      problems.push("the run " + (hasError ? "carries" : "carries no") + " own error, so error must be '" + (hasError ? "exists" : "absent") + "'");
    }

    const hasValue = Object.hasOwn(result, "value");
    if (hasValue !== (params.value === "exists")) {
      problems.push("the run " + (hasValue ? "carries" : "carries no") + " own value, so value must be '" + (hasValue ? "exists" : "absent") + "'");
    }

    if (problems.length === 0) return { ok: true };
    return { ok: false, message: problems.join("; "), locator: { kind: "result" } };
  },
} satisfies PredicateSpecOf<"run.execution@1">;

export const RUN_EXECUTION_SPECS = [RUN_EXECUTION_SPEC];
