/**
 * The unified FieldAssertion (#39 Q3/Q8) and its JSON Pointer substrate.
 *
 * Shared by `launch.param`, `launch.task.json` and `result.field`, so its
 * semantics are pinned here once: object key order is irrelevant, array order is
 * not, a missing path is a *failure* (never a TypeError), `exists` holds for
 * `null`, `absent` means "no own property", and `length` measures arrays and
 * strings only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { assertionIssues, deepEqualJson, evaluateFieldAssertion } from "../../src/predicates/field-assertion.ts";
import { parseJsonPointer, resolveJsonPointer } from "../../src/predicates/json-path.ts";

function failureOf(assertion: Parameters<typeof evaluateFieldAssertion>[0], root: unknown): string {
  const outcome = evaluateFieldAssertion(assertion, root);
  assert.equal(outcome.ok, false, `expected the assertion to fail: ${JSON.stringify(assertion)}`);
  if (outcome.ok) return "";
  return `${outcome.reason}: ${outcome.message}`;
}

test("equals compares JSON deeply: object key order is irrelevant, array order is kept", () => {
  const root = { a: 1, b: [1, 2], c: { x: true, y: null } };
  assert.deepEqual(evaluateFieldAssertion({ path: "", op: "equals", expected: { c: { y: null, x: true }, b: [1, 2], a: 1 } }, root), { ok: true });
  assert.match(failureOf({ path: "/b", op: "equals", expected: [2, 1] }, root), /not-equal/);
  assert.match(failureOf({ path: "/a", op: "equals", expected: 2 }, root), /not-equal/);
  assert.match(failureOf({ path: "/c/x", op: "equals", expected: false }, root), /not-equal/);
});

test("a missing path fails every operation except absent", () => {
  const root = { a: 1 };
  assert.match(failureOf({ path: "/nope", op: "equals", expected: undefined }, root), /path-missing/);
  assert.match(failureOf({ path: "/nope", op: "notEquals", expected: 1 }, root), /path-missing/);
  assert.match(failureOf({ path: "/nope", op: "length", expected: 1 }, root), /path-missing/);
  assert.match(failureOf({ path: "/nope", op: "exists" }, root), /path-missing/);
  assert.deepEqual(evaluateFieldAssertion({ path: "/nope", op: "absent" }, root), { ok: true });
});

test("exists holds for null and absent is about own properties, not truthiness", () => {
  const root = { a: null, b: 0, c: "", d: false };
  for (const path of ["/a", "/b", "/c", "/d"]) {
    assert.deepEqual(evaluateFieldAssertion({ path, op: "exists" }, root), { ok: true }, `${path} exists`);
    assert.match(failureOf({ path, op: "absent" }, root), /path-present/);
  }
  assert.match(failureOf({ path: "/a", op: "equals", expected: 1 }, root), /not-equal/, "null is a value, not a missing path");
});

test("notEquals fails on an equal value and passes on a different one", () => {
  const root = { a: { x: [1, 2] } };
  assert.deepEqual(evaluateFieldAssertion({ path: "/a", op: "notEquals", expected: { x: [1, 3] } }, root), { ok: true });
  assert.match(failureOf({ path: "/a", op: "notEquals", expected: { x: [1, 2] } }, root), /values-equal/);
});

test("length measures arrays and strings only", () => {
  const root = { text: "abcd", list: [1, 2, 3], number: 4 };
  assert.deepEqual(evaluateFieldAssertion({ path: "/text", op: "length", expected: 4 }, root), { ok: true });
  assert.deepEqual(evaluateFieldAssertion({ path: "/list", op: "length", expected: 3 }, root), { ok: true });
  assert.match(failureOf({ path: "/list", op: "length", expected: 2 }, root), /length-mismatch/);
  assert.match(failureOf({ path: "/number", op: "length", expected: 1 }, root), /length-not-measurable/);
});

test("pointers resolve own properties and decode RFC6901 escapes", () => {
  const root = { "a/b": 1, "a~b": 2, nested: { list: [{ ok: true }] } };
  assert.deepEqual(parseJsonPointer(""), { ok: true, tokens: [] });
  assert.deepEqual(parseJsonPointer("/a~1b"), { ok: true, tokens: ["a/b"] });
  assert.deepEqual(parseJsonPointer("/a~0b"), { ok: true, tokens: ["a~b"] });
  assert.deepEqual(parseJsonPointer("/nested/list/0/ok"), { ok: true, tokens: ["nested", "list", "0", "ok"] });
  assert.deepEqual(resolveJsonPointer(root, ["a/b"]), { present: true, value: 1 });
  assert.deepEqual(resolveJsonPointer(root, ["nested", "list", "0", "ok"]), { present: true, value: true });
  assert.equal(resolveJsonPointer(root, ["__proto__"]).present, false, "the prototype chain is not evidence");
  assert.equal(resolveJsonPointer(root, ["nested", "list", "1"]).present, false);
  assert.equal(resolveJsonPointer({ list: [1] }, ["list", "01"]).present, false, "RFC6901 forbids leading zeros");
});

test("a malformed pointer is a params refusal, not a failed check", () => {
  assert.equal(parseJsonPointer("a").ok, false);
  assert.equal(parseJsonPointer("/a~2").ok, false, "an unknown escape is malformed, not literal");
  const issues = assertionIssues("", { path: "agent", op: "exists" });
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.path, "path");
  assert.equal(issues[0]?.code, "path-syntax");
  assert.match(issues[0]?.message ?? "", /RFC6901/);
});

test("length needs a non-negative integer count, refused as a params defect", () => {
  const issues = assertionIssues("", { path: "/a", op: "length", expected: "3" });
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.path, "expected");
  assert.equal(issues[0]?.code, "out-of-range");
  assert.deepEqual(assertionIssues("", { path: "/a", op: "length", expected: 3 }), []);
  assert.deepEqual(assertionIssues("", { path: "", op: "exists" }), []);
});

test("deep equality is total over JSON values and never throws", () => {
  assert.equal(deepEqualJson({ a: [1, { b: null }] }, { a: [1, { b: null }] }), true);
  assert.equal(deepEqualJson([1, 2], [1, 2, 3]), false);
  assert.equal(deepEqualJson(null, undefined), false);
  assert.equal(deepEqualJson(0, false), false);
  assert.equal(deepEqualJson("1", 1), false);
  assert.equal(deepEqualJson({ a: 1 }, { a: 1, b: 2 }), false);
});
