/**
 * Exact Case Digest (contract #43 section 3).
 *
 * `sha256(canonicalJson({target,args,results,controls,checks,expect}))` after
 * applying defaults and sorting exactly two arrays: `results` (by key@occurrence)
 * and `expect.failedChecks`. Every other array keeps its authored order - a
 * control list is a sequence, and reordering it changes what the run means.
 *
 * `path`, `meta`, `source`, `reviewRef` and `teeth` are excluded on purpose: two
 * cases with the same behaviour are duplicates even when their evidence differs,
 * and the digest only ever *reports* that (merging stays a human decision).
 */
import { createHash } from "node:crypto";
import { DEFAULT_OCCURRENCE } from "../../contracts/scenario.ts";
import { canonicalJson } from "../../predicates/digest.ts";
import type { JsonControlStep, JsonResultEntry, JsonScenarioDocumentV2, JsonScenarioSelector } from "../json/types.ts";
import { checkParamsOf } from "./checks.ts";

/** Defaults are applied before hashing, so `{}` and `{ occurrence: 1 }` are one case. */
function selectorValue(selector: JsonScenarioSelector): Record<string, unknown> {
  return { key: selector.key, occurrence: selector.occurrence ?? DEFAULT_OCCURRENCE };
}

function occurrenceOf(selector: JsonScenarioSelector): number {
  return selector.occurrence ?? DEFAULT_OCCURRENCE;
}

/** `key@occurrence` order: numeric on the occurrence, so a@2 sorts before a@10. */
function compareSelectors(left: JsonScenarioSelector, right: JsonScenarioSelector): number {
  if (left.key !== right.key) return left.key < right.key ? -1 : 1;
  return occurrenceOf(left) - occurrenceOf(right);
}

function normalizeResult(entry: JsonResultEntry): Record<string, unknown> {
  return {
    when: selectorValue(entry.when),
    ...(Object.hasOwn(entry, "return") ? { return: entry.return } : {}),
    ...(entry.throw === undefined ? {} : { throw: entry.throw }),
    ...(entry.fault === undefined ? {} : { fault: entry.fault }),
  };
}

function normalizeControl(step: JsonControlStep): Record<string, unknown> {
  return {
    afterStarted: (step.afterStarted ?? []).map(selectorValue),
    ...(step.resolve === undefined ? {} : { resolve: selectorValue(step.resolve) }),
    ...(step.timeout === undefined ? {} : { timeout: step.timeout }),
    ...(step.stop === undefined ? {} : { stop: step.stop }),
  };
}

export function exactCaseDigest(document: JsonScenarioDocumentV2): string {
  const results = [...document.results]
    .sort((left, right) => compareSelectors(left.when, right.when))
    .map(normalizeResult);
  const payload = {
    target: { path: document.target.path, sha256: document.target.sha256 },
    args: document.args,
    results,
    controls: (document.controls ?? []).map(normalizeControl),
    checks: document.checks.map((check) => ({
      name: check.name,
      predicate: check.predicate,
      with: checkParamsOf(check),
    })),
    expect: {
      verdict: document.expect.verdict,
      failedChecks: [...(document.expect.failedChecks ?? [])].sort(),
    },
  };
  return createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
}
