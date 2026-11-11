/**
 * The facts a duplicate report is built from (ticket #62; contract #43 section 3).
 *
 * Every value here is *read off* an already-compiled case: the reference grammar
 * comes from `parseCaseReference`, the canonical `args` serialization from
 * `canonicalJson`, the default occurrence from `DEFAULT_OCCURRENCE` and the digest
 * from the compile layer. Nothing is re-derived, so the report cannot disagree with
 * `validate`/`run` about what a case is.
 *
 * `resultShape` is the one derived fact: contract #43 says a different
 * return/throw shape must never be merged, so the shape is spelled
 * `key@occurrence=return|throw` per selector, sorted. It is a *signature*, not an
 * identity - two cases with one shape can still be different cases.
 */
import { DEFAULT_OCCURRENCE } from "../contracts/scenario.ts";
import { canonicalJson, sha256Hex } from "../predicates/digest.ts";
import { parseCaseReference } from "../scenario/compile/reference.ts";
import type { CompiledScenarioCase } from "../scenario/compile/types.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import type { JsonResultEntry } from "../scenario/json/types.ts";
import type { DedupeCase } from "./types.ts";

export type CaseFactsResult =
  | { readonly ok: true; readonly case: DedupeCase }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** The JSON value domain `args` is validated against (contract #38 sections 2-3). */
type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/**
 * A plain-data copy of a validated JSON value.
 *
 * The strict parser hands back null-prototype records; a report that carried them
 * would break `deepEqual` in every consumer for a reason nobody should have to
 * debug. `args` is schema-validated JSON (no undefined, function, bigint or
 * symbol), so this copy is lossless - and unlike
 * `JSON.parse(JSON.stringify(...))` it cannot throw on input the schema accepted.
 */
function plainJson(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map((entry) => plainJson(entry));
  if (value !== null && typeof value === "object") {
    // SAFETY: the array member of the domain was excluded by the guard above, so
    // what is left is the string-keyed object member.
    const source = value as Readonly<Record<string, JsonValue>>;
    const copy: Record<string, JsonValue> = {};
    for (const key of Object.keys(source)) copy[key] = plainJson(source[key] as JsonValue);
    return copy;
  }
  return value;
}

/**
 * The `args` object in plain form.
 *
 * SAFETY: the schema validates `args` as an object and the strict parser only ever
 * produces JSON values, so the cast names the domain the loader already enforced.
 */
function plainArgs(args: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  // SAFETY: the schema validates `args` as an object whose leaves are JSON values,
  // which is exactly the `JsonValue` domain this copy speaks.
  const value = args as unknown as JsonValue;
  // SAFETY: `plainJson` preserves the shape it is given, and the input was an object.
  return plainJson(value) as Readonly<Record<string, unknown>>;
}

/** Lexical order for the tokens this module builds (never numbers). */
function lexical(left: string, right: string): number {
  return left < right ? -1 : 1;
}

/** `a@1=return,b@2=throw`, sorted: the shape a merge must not conflate. */
function resultShape(results: readonly JsonResultEntry[]): string {
  return results
    .map((entry) => {
      const occurrence = entry.when.occurrence ?? DEFAULT_OCCURRENCE;
      const kind = entry.throw === undefined ? "return" : "throw";
      return `${entry.when.key}@${String(occurrence)}=${kind}`;
    })
    .sort(lexical)
    .join(",");
}

/**
 * One compiled case -> one report row.
 *
 * The reference is parsed rather than split by hand: the `<carrier>--<case>` join
 * has exactly one spelling (reference.ts), and a report that guessed it again
 * could disagree with the loader about which case it looked at.
 */
export function caseFacts(scenario: CompiledScenarioCase): CaseFactsResult {
  const parsed = parseCaseReference(scenario.identity.reference);
  if (!parsed.ok) {
    // The schema validates family/name/carrier, so a compiled case always parses;
    // if that ever stopped being true the scan refuses instead of inventing a name.
    return { ok: false, issues: [validationIssue("invalid-value", parsed.issue.message, "")] };
  }
  const document = scenario.document;
  // The digest is a hash of the canonical text, and the readable copy is the very
  // same value in plain form, so the two can never disagree.
  const argsText = canonicalJson(document.args);
  return {
    ok: true,
    case: {
      file: scenario.identity.path,
      sourceKind: scenario.identity.sourceKind,
      reference: scenario.identity.reference,
      family: parsed.reference.family,
      carrier: parsed.reference.carrier,
      caseName: parsed.reference.caseName,
      targetPath: document.target.path,
      targetSha256: document.target.sha256,
      argsDigest: sha256Hex(argsText),
      args: plainArgs(document.args),
      predicateIds: scenario.checks.map((check) => check.predicate).sort(lexical),
      resultShape: resultShape(document.results),
      digest: scenario.exactCaseDigest,
    },
  };
}
