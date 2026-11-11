/**
 * Field-shaped launch predicates: `launch.param` and `launch.task.json`
 * (#39 Q3/Q4/Q7).
 *
 * Both embed the same {@link FieldAssertion} as `result.field`; the only
 * difference is the document the pointer resolves against - a launch's raw params,
 * or the single-line JSON after the *last* marker in the task text (R5: a target
 * that quotes an earlier ledger verbatim must not make a stale copy look current).
 */
import type { LaunchParamParams, LaunchTaskJsonParams, PredicateEvidence, PredicateVerdict, PredicateSpecOf } from "../types.ts";
import { SELECTOR_SCHEMA, fieldAssertionObject } from "../schema-parts.ts";
import { DEFAULT_OCCURRENCE } from "../../contracts/scenario.ts";
import { assertionIssues, evaluateFieldAssertion, type FieldAssertionOutcome } from "../field-assertion.ts";
import { callLabel, preview, readTask, selectLaunch } from "../evidence.ts";

const PARAM_SCHEMA = fieldAssertionObject({ selector: SELECTOR_SCHEMA }, ["selector"]);

const TASK_JSON_SCHEMA = fieldAssertionObject(
  { selector: SELECTOR_SCHEMA, marker: { kind: "string", nonEmpty: true, maxLength: 512 } },
  ["selector", "marker"],
);

function failureOf(call: { readonly key: string; readonly occurrence: number }, what: string, outcome: FieldAssertionOutcome): PredicateVerdict {
  if (outcome.ok) return { ok: true };
  return {
    ok: false,
    message: `launch ${call.key}@${call.occurrence} ${what}: ${outcome.message}`,
    locator: { kind: "launch", key: call.key, occurrence: call.occurrence },
  };
}

export const LAUNCH_PARAM_SPEC = {
  name: "launch.param",
  version: 1,
  summary: "a FieldAssertion over one launch's raw params",
  params: PARAM_SCHEMA,
  refine: (params: LaunchParamParams) => assertionIssues("", params),
  evaluate: (params: LaunchParamParams, evidence: PredicateEvidence): PredicateVerdict => {
    const found = selectLaunch(evidence.calls, params.selector);
    if (!found.ok) {
      return { ok: false, message: found.message, locator: { kind: "launch", key: params.selector.key, occurrence: params.selector.occurrence ?? DEFAULT_OCCURRENCE } };
    }
    const call = found.value;
    const outcome = evaluateFieldAssertion(params, call.params);
    if (outcome.ok) return { ok: true };
    return {
      ok: false,
      message: `launch ${callLabel(call)} params: ${outcome.message}`,
      locator: { kind: "launch", key: call.key, occurrence: call.occurrence, path: params.path },
    };
  },
} satisfies PredicateSpecOf<"launch.param@1">;

export const LAUNCH_TASK_JSON_SPEC = {
  name: "launch.task.json",
  version: 1,
  summary: "a FieldAssertion over the single-line JSON after the last marker in the task text",
  params: TASK_JSON_SCHEMA,
  refine: (params: LaunchTaskJsonParams) => [
    ...assertionIssues("", params),
    // The marker delimits one line; a marker containing a newline could only be
    // matched by accident, so it is refused as a params defect.
    ...(params.marker.includes("\n")
      ? [{ path: "marker", code: "not-allowed-value" as const, message: "marker must be a single line; the JSON body is read from the marker's line" }]
      : []),
  ],
  evaluate: (params: LaunchTaskJsonParams, evidence: PredicateEvidence): PredicateVerdict => {
    const locator = { kind: "launch" as const, key: params.selector.key, occurrence: params.selector.occurrence ?? DEFAULT_OCCURRENCE };
    const found = selectLaunch(evidence.calls, params.selector);
    if (!found.ok) return { ok: false, message: found.message, locator };
    const call = found.value;
    const task = readTask(call);
    if (!task.ok) return { ok: false, message: `launch ${callLabel(call)}: ${task.message}`, locator };
    // R5: the LAST marker wins. A target that quotes an older ledger further down
    // the prompt must not be able to make a stale copy look like the current one.
    const markerAt = task.value.lastIndexOf(params.marker);
    if (markerAt === -1) {
      return { ok: false, message: `launch ${callLabel(call)} carried no ${preview(params.marker)} marker, so there is no machine-readable block to read`, locator };
    }
    const rest = task.value.slice(markerAt + params.marker.length);
    const line = (rest.split("\n")[0] ?? "").trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { ok: false, message: `launch ${callLabel(call)}: the JSON after the last ${preview(params.marker)} marker is malformed JSON (${preview(line, 48)})`, locator };
    }
    return failureOf(call, `marker JSON after the last ${preview(params.marker)} marker`, evaluateFieldAssertion(params, parsed));
  },
} satisfies PredicateSpecOf<"launch.task.json@1">;

export const LAUNCH_FIELD_SPECS = [LAUNCH_PARAM_SPEC, LAUNCH_TASK_JSON_SPEC];
