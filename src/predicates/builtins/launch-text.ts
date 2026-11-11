/**
 * `launch.text`: literal and deterministic-wildcard assertions over a launch's
 * task or output (#39 Q4/Q8).
 *
 * Case-sensitive literals, `*` as the only metacharacter, and at least one matcher
 * array - a text predicate with no matcher would be a check that cannot fail.
 * Every violated matcher is reported, so one failing run shows the whole list
 * instead of only the first problem.
 */
import type { LaunchTextParams, PredicateEvidence, PredicateVerdict, PredicateSpecOf } from "../types.ts";
import type { ParamIssue, SchemaNode } from "../schema.ts";
import { SELECTOR_SCHEMA, TEXT_ARRAY_SCHEMA } from "../schema-parts.ts";
import { DEFAULT_OCCURRENCE } from "../../contracts/scenario.ts";
import { matchesWildcard } from "../wildcard.ts";
import { callLabel, preview, readOutput, readTask, selectLaunch } from "../evidence.ts";

const TEXT_SCHEMA: SchemaNode = {
  kind: "object",
  properties: {
    selector: SELECTOR_SCHEMA,
    source: { kind: "literal", allowed: ["task", "output"] },
    contains: TEXT_ARRAY_SCHEMA,
    notContains: TEXT_ARRAY_SCHEMA,
    wildcards: TEXT_ARRAY_SCHEMA,
    notWildcards: TEXT_ARRAY_SCHEMA,
  },
  required: ["selector", "source"],
};

const MATCHER_KEYS = ["contains", "notContains", "wildcards", "notWildcards"] as const;

function matcherCount(params: LaunchTextParams): number {
  let total = 0;
  for (const key of MATCHER_KEYS) {
    const list = params[key];
    if (list !== undefined) total += list.length;
  }
  return total;
}

function textRefine(params: LaunchTextParams): readonly ParamIssue[] {
  if (matcherCount(params) > 0) return [];
  return [
    {
      path: "",
      code: "too-few-items",
      message: `at least one of ${MATCHER_KEYS.join("/")} must carry a matcher; a text check with no matcher can never fail`,
    },
  ];
}

/** Every violated matcher, in authored order; the caller reports them together. */
function violationsOf(text: string, params: LaunchTextParams): readonly string[] {
  const violations: string[] = [];
  (params.contains ?? []).forEach((needle, index) => {
    if (!text.includes(needle)) violations.push(`contains[${index}] ${preview(needle)} is not present`);
  });
  (params.notContains ?? []).forEach((needle, index) => {
    if (text.includes(needle)) violations.push(`notContains[${index}] ${preview(needle)} is present`);
  });
  (params.wildcards ?? []).forEach((pattern, index) => {
    if (!matchesWildcard(text, pattern)) violations.push(`wildcards[${index}] ${preview(pattern)} does not match`);
  });
  (params.notWildcards ?? []).forEach((pattern, index) => {
    if (matchesWildcard(text, pattern)) violations.push(`notWildcards[${index}] ${preview(pattern)} matches`);
  });
  return violations;
}

export const LAUNCH_TEXT_SPEC = {
  name: "launch.text",
  version: 1,
  summary: "literal/wildcard text assertions over a launch task or output",
  params: TEXT_SCHEMA,
  refine: textRefine,
  evaluate: (params: LaunchTextParams, evidence: PredicateEvidence): PredicateVerdict => {
    const locator = { kind: "launch" as const, key: params.selector.key, occurrence: params.selector.occurrence ?? DEFAULT_OCCURRENCE };
    const found = selectLaunch(evidence.calls, params.selector);
    if (!found.ok) return { ok: false, message: found.message, locator };
    const call = found.value;
    const text = params.source === "task" ? readTask(call) : readOutput(call);
    if (!text.ok) return { ok: false, message: text.message, locator };
    const violations = violationsOf(text.value, params);
    if (violations.length === 0) return { ok: true };
    const shown = violations.slice(0, 4).join("; ");
    const rest = violations.length > 4 ? ` (+${violations.length - 4} more)` : "";
    return {
      ok: false,
      message: `launch ${callLabel(call)} ${params.source} text violates ${violations.length} assertion(s): ${shown}${rest}`,
      locator,
    };
  },
} satisfies PredicateSpecOf<"launch.text@1">;

export const LAUNCH_TEXT_SPECS = [LAUNCH_TEXT_SPEC];
