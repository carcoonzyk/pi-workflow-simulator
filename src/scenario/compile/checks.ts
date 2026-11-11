/**
 * JSON checks -> runnable invariant checks (#39 sections 2-4, #52 delivery).
 *
 * The authored form is `{name, predicate, with?}` (contract #38 section 2); the
 * registry's compiled form is `{id, predicate, params}` (lane A2). This module is
 * the single place that bridge happens, so `validate` and `run` cannot disagree
 * about which predicates exist.
 *
 * Every refusal keeps the registry's own classification visible in the message
 * (`[unknown-predicate]`, `[unknown-version]`, `[invalid-params]`,
 * `[duplicate-check-id]`) while speaking A1's issue vocabulary, so the CLI and the
 * Codemode tool render one issue shape. Extending that vocabulary is A1's decision,
 * not a side effect of this bridge.
 *
 * A compiled check is an {@link InvariantCheck} closure: the existing `runChecks`
 * pipeline already classifies a thrown `AssertionError` as `failed` and any other
 * throw as `error`, which is exactly #39's failed/error split.
 */
import { AssertionError } from "node:assert";
import type { InvariantCheck } from "../../contracts/scenario.ts";
import { DEFAULT_OCCURRENCE } from "../../contracts/scenario.ts";
import {
  compileCheckSpecs,
  type CheckLocator,
  type CompiledCheck,
  type CompileIssue,
  type PredicateEvidence,
  type PredicateVerdict,
} from "../../predicates/index.ts";
import { pointerJoin, validationIssue, type ValidationIssue } from "../json/issues.ts";
import type { JsonScenarioCheck } from "../json/types.ts";
import type { CompiledCheckIdentity } from "./types.ts";

export interface CompiledJsonChecks {
  readonly checks: Readonly<Record<string, InvariantCheck>>;
  readonly identities: readonly CompiledCheckIdentity[];
}

export type JsonCheckCompileResult =
  | { readonly ok: true; readonly compiled: CompiledJsonChecks }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** Contract #38 section 2: `with` defaults to `{}`; absent params are not "any params". */
export function checkParamsOf(check: JsonScenarioCheck): Readonly<Record<string, unknown>> {
  return check.with ?? {};
}

function issueCode(issue: CompileIssue): ValidationIssue["code"] {
  switch (issue.code) {
    case "duplicate-check-id":
      return "duplicate-check-name";
    case "invalid-check":
      return "invalid-type";
    case "unknown-predicate":
    case "unknown-version":
    case "invalid-params":
      return "invalid-value";
  }
}

function issuePointer(issue: CompileIssue, index: number): string {
  const base = pointerJoin("/checks", index);
  switch (issue.code) {
    case "duplicate-check-id":
      return pointerJoin(base, "name");
    case "unknown-predicate":
    case "unknown-version":
      return pointerJoin(base, "predicate");
    case "invalid-params":
      // `issue.path` is params-relative ("" = the whole params object).
      return issue.path === "" ? pointerJoin(base, "with") : pointerJoin(pointerJoin(base, "with"), issue.path);
    case "invalid-check":
      return issue.path === "" ? base : pointerJoin(base, issue.path);
  }
}

function issueMessage(issue: CompileIssue, index: number): string {
  const label = issue.checkId === null ? "checks[" + index + "]" : "check '" + issue.checkId + "'";
  return label + ": [" + issue.code + "] " + issue.message;
}

/** A compact, bounded locator suffix; the report message names what the check read. */
function locatorSuffix(locator: CheckLocator | undefined): string {
  if (locator === undefined) return "";
  const parts: string[] = [locator.kind];
  if (locator.key !== undefined) {
    parts.push(locator.key + "@" + String(locator.occurrence ?? DEFAULT_OCCURRENCE));
  }
  if (locator.path !== undefined) parts.push(locator.path === "" ? "(root)" : locator.path);
  if (locator.index !== undefined) parts.push("#" + String(locator.index));
  if (locator.assertion !== undefined) parts.push("assertion " + String(locator.assertion));
  return " (at " + parts.join(" ") + ")";
}

function toInvariantCheck(check: CompiledCheck): InvariantCheck {
  return (context) => {
    // Compiled params are the predicate's own type by construction (compile.ts).
    const evaluate = check.spec.evaluate as (params: unknown, evidence: PredicateEvidence) => PredicateVerdict;
    const verdict = evaluate(check.params, { calls: context.calls, result: context.result });
    if (verdict.ok) return;
    // AssertionError is the pipeline's "this invariant is violated" signal; the
    // predicate's own internal faults stay ordinary throws -> check `error`.
    throw new AssertionError({
      message:
        check.checkId + " (" + check.predicate + ") failed: " + verdict.message + locatorSuffix(verdict.locator),
    });
  };
}

export function compileJsonChecks(checks: readonly JsonScenarioCheck[]): JsonCheckCompileResult {
  const compiled = compileCheckSpecs(
    checks.map((check) => ({ id: check.name, predicate: check.predicate, params: checkParamsOf(check) })),
  );
  if (!compiled.ok) {
    return {
      ok: false,
      issues: compiled.issues.map((issue) => {
        const index = issue.checkIndex < 0 ? 0 : issue.checkIndex;
        return validationIssue(issueCode(issue), issueMessage(issue, index), issuePointer(issue, index));
      }),
    };
  }

  const runnable: Record<string, InvariantCheck> = {};
  const identities: CompiledCheckIdentity[] = [];
  for (const check of compiled.checks) {
    runnable[check.checkId] = toInvariantCheck(check);
    identities.push({ name: check.checkId, predicate: check.predicate });
  }
  return { ok: true, compiled: { checks: runnable, identities } };
}
