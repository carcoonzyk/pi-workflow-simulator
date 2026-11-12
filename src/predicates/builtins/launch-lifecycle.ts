/**
 * Child-launch lifecycle predicates: `launch.lifecycle@1` and `launch.result@1`
 * (#39 comment 9661 sections 2.1-2.2, admitted by the W9/oracle2 ruling).
 *
 * These exist because the eleven-predicate registry could not read two facts the
 * old TypeScript checks asserted, and the measured consequence was a false green:
 * the same trace the TS checks called a VIOLATION came back as PASS.
 *
 * - `launch.lifecycle@1` reads the *lifecycle* of one actual launch: its outcome,
 *   whether it has a settlement event, and whether it carries its own `result`.
 *   The three are compared independently, because deriving one from another would
 *   reproduce exactly the bug the predicate was admitted to close.
 * - `launch.result@1` reads the *whole child result document*, so a field that is
 *   not `output` (`/error`, `/runId`, `/ok`) or a verbatim comparison against a
 *   declared table entry becomes expressible without `contains`.
 *
 * A missing child result is a *failure for every operation*, including
 * `op: "absent"`: "no own property at /x" is a fact about a document that
 * exists, and pretending otherwise is what let an interrupted run look successful.
 */
import type {
  CheckLocator,
  LaunchLifecycleParams,
  LaunchResultParams,
  PredicateEvidence,
  PredicateSpecOf,
  PredicateVerdict,
} from "../types.ts";
import { LAUNCH_OUTCOMES, PRESENCE_VALUES } from "../types.ts";
import type { SchemaNode } from "../schema.ts";
import { assertionIssues, evaluateFieldAssertion } from "../field-assertion.ts";
import { callLabel, describeLaunches, selectLaunch, selectorLabel } from "../evidence.ts";
import { fieldAssertionObject, SELECTOR_SCHEMA } from "../schema-parts.ts";

const LIFECYCLE_SCHEMA: SchemaNode = {
  kind: "object",
  properties: {
    selector: SELECTOR_SCHEMA,
    outcome: { kind: "literal", allowed: [...LAUNCH_OUTCOMES] },
    settled: { kind: "literal", allowed: [true, false] },
    result: { kind: "literal", allowed: [...PRESENCE_VALUES] },
  },
  required: ["selector", "outcome", "settled", "result"],
};

const LAUNCH_RESULT_SCHEMA = fieldAssertionObject({ selector: SELECTOR_SCHEMA }, ["selector"]);

/** One verdict from every independent mismatch; an empty list is a pass. */
function joined(problems: readonly string[], locator: CheckLocator): PredicateVerdict {
  return problems.length === 0 ? { ok: true } : { ok: false, message: problems.join("; "), locator };
}

export const LAUNCH_LIFECYCLE_SPEC = {
  name: "launch.lifecycle",
  version: 1,
  summary: "one actual launch reports the declared outcome, settlement event and own-result presence",
  params: LIFECYCLE_SCHEMA,
  evaluate: (params: LaunchLifecycleParams, evidence: PredicateEvidence): PredicateVerdict => {
    const selected = selectLaunch(evidence.calls, params.selector);
    if (!selected.ok) return { ok: false, message: selected.message, locator: { kind: "launch", key: params.selector.key } };
    const call = selected.value;
    const problems: string[] = [];

    // Read #1: the outcome itself, verbatim.
    if (call.outcome !== params.outcome) {
      problems.push("launch " + callLabel(call) + " reports outcome '" + call.outcome + "', not the declared '" + params.outcome + "'");
    }

    // Read #2: the settlement event, never inferred from the outcome.
    const settled = call.settledAt !== null;
    if (settled !== params.settled) {
      problems.push(
        "launch " + callLabel(call) + " is " + (settled ? "settled" : "still pending") +
          " (settledAt " + (call.settledAt === null ? "is null" : "is set") + "), so settled must be " + String(settled),
      );
    }

    // Read #3: own-property presence of the child result, never truthiness.
    const hasResult = Object.hasOwn(call, "result");
    if (hasResult !== (params.result === "exists")) {
      problems.push(
        "launch " + callLabel(call) + (hasResult ? " carries its own child result" : " carries no own child result") +
          ", so result must be '" + (hasResult ? "exists" : "absent") + "'",
      );
    }

    return joined(problems, { kind: "launch", key: call.key, occurrence: call.occurrence });
  },
} satisfies PredicateSpecOf<"launch.lifecycle@1">;

export const LAUNCH_RESULT_SPEC = {
  name: "launch.result",
  version: 1,
  summary: "a FieldAssertion whose root is the complete child result a launch produced",
  params: LAUNCH_RESULT_SCHEMA,
  refine: (params: LaunchResultParams) => assertionIssues("", params),
  evaluate: (params: LaunchResultParams, evidence: PredicateEvidence): PredicateVerdict => {
    const selected = selectLaunch(evidence.calls, params.selector);
    if (!selected.ok) return { ok: false, message: selected.message, locator: { kind: "launch", key: params.selector.key } };
    const call = selected.value;
    const locator: CheckLocator = { kind: "launch", key: call.key, occurrence: call.occurrence, path: params.path };
    if (!Object.hasOwn(call, "result")) {
      // Every operation fails here, `absent` included: there is no document to
      // assert a path inside of.
      const launched = describeLaunches(evidence.calls);
      return {
        ok: false,
        message:
          "launch " + callLabel(call) + " ended " + call.outcome + " and has no child result; op '" + params.op +
          "' needs one (the run launched " + launched + ")",
        locator,
      };
    }
    // The assertion root is the whole child result, so /output, /error, /runId and
    // every other child field are readable through the one comparison dialect.
    const outcome = evaluateFieldAssertion(params, call.result);
    if (outcome.ok) return { ok: true };
    return { ok: false, message: "launch " + selectorLabel(params.selector) + " child result: " + outcome.message, locator };
  },
} satisfies PredicateSpecOf<"launch.result@1">;

export const LAUNCH_LIFECYCLE_SPECS = [LAUNCH_LIFECYCLE_SPEC, LAUNCH_RESULT_SPEC];
