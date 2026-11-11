/**
 * One comparison implementation for `launch.param`, `launch.task.json` and
 * `result.field` (#39 Q3, Resolution section 3).
 *
 * Semantics are deliberately boring and total:
 * - `equals`: deep JSON equality, object key order irrelevant, array order kept;
 * - `notEquals`: the path must still exist - a missing path is a failure, not a
 *   vacuous pass;
 * - `exists`: true for `null`; `absent`: only "no own property at this path";
 * - `length`: arrays and strings only; any other value is a failed check.
 *
 * Nothing here throws. A malformed pointer is a *params* refusal
 * ({@link assertionIssues}), and every evidence-side problem is a `failed` reason.
 */
import type { FieldAssertion } from "./types.ts";
import type { ParamIssue } from "./schema.ts";
import { childPath } from "./schema.ts";
import { preview } from "./evidence.ts";
import { parseJsonPointer, resolveJsonPointer } from "./json-path.ts";

export type FieldFailureReason =
  | "invalid-path"
  | "path-missing"
  | "path-present"
  | "not-equal"
  | "values-equal"
  | "length-not-measurable"
  | "length-mismatch";

export type FieldAssertionOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: FieldFailureReason; readonly message: string };

/** A field assertion as authored: the union, or the same fields after parsing. */
export interface AssertionLike {
  readonly path: string;
  readonly op: string;
  readonly expected?: unknown;
}

/**
 * Params-level issues for a field assertion: pointer syntax and the `length`
 * coupling. Both are *compile* refusals (`invalid-params`), never check failures:
 * a malformed pointer or a `length` with a non-count is an authored mistake, not
 * an incident.
 */
export function assertionIssues(prefix: string, assertion: AssertionLike): readonly ParamIssue[] {
  const issues: ParamIssue[] = [];
  const parsed = parseJsonPointer(assertion.path);
  if (!parsed.ok) issues.push({ path: childPath(prefix, "path"), code: "path-syntax", message: parsed.message });
  const expectedPath = childPath(prefix, "expected");
  const compares = assertion.op === "equals" || assertion.op === "notEquals" || assertion.op === "length";
  if (compares && assertion.expected === undefined) {
    issues.push({ path: expectedPath, code: "missing-required", message: `is required when op is '${assertion.op}'` });
  }
  if (!compares && assertion.expected !== undefined) {
    issues.push({ path: expectedPath, code: "unexpected-property", message: `must be absent when op is '${assertion.op}'` });
  }
  if (assertion.op === "length") {
    const expected = assertion.expected;
    const valid = typeof expected === "number" && Number.isInteger(expected) && expected >= 0;
    if (!valid && expected !== undefined) {
      issues.push({ path: expectedPath, code: "out-of-range", message: "op 'length' needs a non-negative integer expected count" });
    }
  }
  return issues;
}

/**
 * Deep JSON equality: object key sets must match regardless of order, arrays must
 * match element by element, and primitives compare strictly (so `1` and `"1"` and
 * `true` are three different values).
 */
export function deepEqualJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    return left.every((item, index) => deepEqualJson(item, right[index]));
  }
  if (typeof left !== "object" || typeof right !== "object") return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  if (leftKeys.length !== Object.keys(rightRecord).length) return false;
  return leftKeys.every((key) => Object.hasOwn(rightRecord, key) && deepEqualJson(leftRecord[key], rightRecord[key]));
}

function missing(where: string): FieldAssertionOutcome {
  return { ok: false, reason: "path-missing", message: `${where} does not exist; neither the key nor the array index is present` };
}

/** Evaluates one assertion against a document; `path: ""` is the document itself. */
export function evaluateFieldAssertion(assertion: FieldAssertion, root: unknown): FieldAssertionOutcome {
  const parsed = parseJsonPointer(assertion.path);
  if (!parsed.ok) return { ok: false, reason: "invalid-path", message: parsed.message };
  const hit = resolveJsonPointer(root, parsed.tokens);
  const where = assertion.path === "" ? "the document root" : `path '${assertion.path}'`;

  switch (assertion.op) {
    case "absent":
      return hit.present
        ? { ok: false, reason: "path-present", message: `${where} exists (${preview(hit.value)}); 'absent' requires no own property there` }
        : { ok: true };
    case "exists":
      return hit.present ? { ok: true } : missing(where);
    case "equals":
      if (!hit.present) return missing(where);
      return deepEqualJson(hit.value, assertion.expected)
        ? { ok: true }
        : { ok: false, reason: "not-equal", message: `${where} is ${preview(hit.value)}, which is not equal to ${preview(assertion.expected)}` };
    case "notEquals":
      if (!hit.present) return missing(where);
      return deepEqualJson(hit.value, assertion.expected)
        ? { ok: false, reason: "values-equal", message: `${where} is equal to the forbidden value ${preview(assertion.expected)}` }
        : { ok: true };
    case "length": {
      if (!hit.present) return missing(where);
      const value = hit.value;
      if (typeof value !== "string" && !Array.isArray(value)) {
        return {
          ok: false,
          reason: "length-not-measurable",
          message: `${where} is ${Array.isArray(value) ? "an array" : typeof value}; 'length' measures arrays and strings only`,
        };
      }
      const expected = assertion.expected;
      if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 0) {
        return { ok: false, reason: "length-not-measurable", message: `${where} was compared with ${preview(expected)}, not an expected length` };
      }
      return value.length === expected
        ? { ok: true }
        : { ok: false, reason: "length-mismatch", message: `${where} has length ${value.length}, not ${expected}` };
    }
  }
}
