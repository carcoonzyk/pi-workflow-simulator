/**
 * Order and counting predicates: `launch.sequence`, `launch.count`,
 * `launch.before` (#39 Q7).
 *
 * All three are questions about *actual launches* - the calls the kernel really
 * opened. A raw call the kernel answered from reuse never became a launch, so it
 * can neither appear in the order nor be counted, and a launch that never settled
 * can never be "before" anything.
 */
import type { LaunchBeforeParams, LaunchCountParams, LaunchSequenceParams, PredicateEvidence, PredicateVerdict, PredicateSpecOf } from "../types.ts";
import type { SchemaNode } from "../schema.ts";
import { SELECTOR_SCHEMA } from "../schema-parts.ts";
import { DEFAULT_OCCURRENCE } from "../../contracts/scenario.ts";
import type { CallProjection } from "../../contracts/scenario.ts";
import { settledBefore } from "../intervals.ts";
import { callLabel, preview, selectLaunch, selectorLabel } from "../evidence.ts";

const SEQUENCE_SCHEMA: SchemaNode = {
  kind: "object",
  properties: {
    expected: { kind: "array", items: SELECTOR_SCHEMA, maxItems: 128 },
  },
  required: ["expected"],
};

const COUNT_SCHEMA: SchemaNode = {
  kind: "union",
  variants: [
    {
      kind: "object",
      properties: {
        key: { kind: "string", nonEmpty: true, maxLength: 512 },
        occurrence: { kind: "integer", min: 1 },
        expected: { kind: "integer", min: 0 },
      },
      required: ["key", "expected"],
    },
    {
      kind: "object",
      properties: {
        keyPrefix: { kind: "string", nonEmpty: true, maxLength: 512 },
        expected: { kind: "integer", min: 0 },
      },
      required: ["keyPrefix", "expected"],
    },
  ],
};

const BEFORE_SCHEMA: SchemaNode = {
  kind: "object",
  properties: { earlier: SELECTOR_SCHEMA, later: SELECTOR_SCHEMA },
  required: ["earlier", "later"],
};

function countMatcher(params: LaunchCountParams): (call: CallProjection) => boolean {
  if (params.keyPrefix !== undefined) {
    const prefix = params.keyPrefix;
    return (call) => call.key.startsWith(prefix);
  }
  const key = params.key;
  const occurrence = params.occurrence;
  // Omitting `occurrence` counts every occurrence of the key; naming one narrows to it.
  return occurrence === undefined ? (call) => call.key === key : (call) => call.key === key && call.occurrence === occurrence;
}

function countTarget(params: LaunchCountParams): string {
  if (params.keyPrefix !== undefined) return `key prefix '${params.keyPrefix}'`;
  const occurrence = params.occurrence === undefined ? "" : ` occurrence ${params.occurrence}`;
  return `key '${params.key}'${occurrence}`;
}

export const LAUNCH_SEQUENCE_SPEC = {
  name: "launch.sequence",
  version: 1,
  summary: "the exact order of actual launches, compared as key@occurrence",
  params: SEQUENCE_SCHEMA,
  evaluate: (params: LaunchSequenceParams, evidence: PredicateEvidence): PredicateVerdict => {
    const actual = evidence.calls.map(callLabel);
    const expected = params.expected.map(selectorLabel);
    const divergences: string[] = [];
    const total = Math.max(actual.length, expected.length);
    for (let index = 0; index < total; index += 1) {
      const want = expected[index];
      const got = actual[index];
      if (want === got) continue;
      divergences.push(`index ${index}: expected ${want ?? "nothing"}, the run had ${got ?? "nothing"}`);
    }
    if (divergences.length === 0) return { ok: true };
    const shown = divergences.slice(0, 4).join("; ");
    const rest = divergences.length > 4 ? ` (+${divergences.length - 4} more divergences)` : "";
    return {
      ok: false,
      message: `actual launch order ${preview(actual)} does not match the expected ${expected.length} entries ${preview(expected)}; first divergence at ${shown}${rest}`,
      locator: { kind: "launch", index: Number(divergences[0]?.slice(6).split(":")[0]) },
    };
  },
} satisfies PredicateSpecOf<"launch.sequence@1">;

export const LAUNCH_COUNT_SPEC = {
  name: "launch.count",
  version: 1,
  summary: "how many actual launches one key or key prefix produced; reuse is not a launch",
  params: COUNT_SCHEMA,
  evaluate: (params: LaunchCountParams, evidence: PredicateEvidence): PredicateVerdict => {
    // Reused raw calls live on `evidence.reuses` and are deliberately not counted:
    // they were answered by an earlier launch, so they are not launches (#39 Q7).
    const matched = evidence.calls.filter(countMatcher(params));
    if (matched.length === params.expected) return { ok: true };
    const reused = evidence.reuses?.length ?? 0;
    const reuseNote = reused === 0 ? "" : `; ${reused} raw call(s) were served from reuse and are not launches`;
    const locator =
      params.keyPrefix !== undefined
        ? { kind: "launch" as const }
        : { kind: "launch" as const, key: params.key, occurrence: params.occurrence ?? DEFAULT_OCCURRENCE };
    return {
      ok: false,
      message: `${countTarget(params)}: expected ${params.expected} actual launches, saw ${matched.length} actual launch${matched.length === 1 ? "" : "es"}${reuseNote}`,
      locator,
    };
  },
} satisfies PredicateSpecOf<"launch.count@1">;

export const LAUNCH_BEFORE_SPEC = {
  name: "launch.before",
  version: 1,
  summary: "the earlier launch settled before the later one opened",
  params: BEFORE_SCHEMA,
  evaluate: (params: LaunchBeforeParams, evidence: PredicateEvidence): PredicateVerdict => {
    const locator = { kind: "launch" as const, key: params.earlier.key, occurrence: params.earlier.occurrence ?? DEFAULT_OCCURRENCE };
    const earlierRead = selectLaunch(evidence.calls, params.earlier);
    if (!earlierRead.ok) return { ok: false, message: earlierRead.message, locator };
    const laterRead = selectLaunch(evidence.calls, params.later);
    if (!laterRead.ok) return { ok: false, message: laterRead.message, locator };
    const earlier = earlierRead.value;
    const later = laterRead.value;
    if (earlier.settledAt === null) {
      return {
        ok: false,
        message: `launch ${callLabel(earlier)} never settled, so it can never be before ${callLabel(later)}; a pending launch is not a barrier`,
        locator,
      };
    }
    if (settledBefore(earlier, later)) return { ok: true };
    return {
      ok: false,
      message: `launch ${callLabel(earlier)} settled at event ${earlier.settledAt}, which is not before launch ${callLabel(later)} opened at event ${later.openedAt}; the settlement barrier is missing`,
      locator,
    };
  },
} satisfies PredicateSpecOf<"launch.before@1">;

export const LAUNCH_ORDER_SPECS = [LAUNCH_SEQUENCE_SPEC, LAUNCH_COUNT_SPEC, LAUNCH_BEFORE_SPEC];
