/**
 * Compile-time refusal of everything a scenario can get wrong about a check
 * (pi-workflow-simulator#39 Q5/Q9, Resolution section 4; ticket #50).
 *
 * Two layers are exercised here on purpose:
 *
 * - at *type* level, the params map rejects wrong shapes, a missing `expected` for
 *   `equals` and a `key`+`keyPrefix` combination before any runtime code runs
 *   (the `@ts-expect-error` lines below fail the build if they ever start
 *   compiling);
 * - at *runtime* level, the same shapes are refused with a named issue whose path
 *   points at the offending field, because JSON input never passes through tsc.
 *
 * "Invalid params" must never become a failed check or an `error` record: it is a
 * preflight refusal, so a scenario with a broken check cannot run at all.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { compileCheckSpecs, compileChecks } from "../../src/predicates/index.ts";
import type { CheckSpec } from "../../src/predicates/types.ts";

interface InvalidCase {
  readonly predicate: string;
  readonly params: unknown;
  /** Expected issue path, when the schema can name exactly one field. */
  readonly path?: string;
  /** Text the refusal message must carry, so the mechanism is named. */
  readonly mentions: string;
}

const INVALID: readonly InvalidCase[] = [
  { predicate: "launch.sequence@1", params: { expected: "lane-a" }, path: "expected", mentions: "array" },
  { predicate: "launch.sequence@1", params: {}, path: "expected", mentions: "required" },
  { predicate: "launch.count@1", params: { key: "a", keyPrefix: "b", expected: 1 }, path: "keyPrefix", mentions: "keyPrefix" },
  { predicate: "launch.count@1", params: { key: "a", expected: -1 }, path: "expected", mentions: ">= 0" },
  { predicate: "launch.count@1", params: { key: "a", occurrence: 0, expected: 1 }, path: "occurrence", mentions: ">= 1" },
  { predicate: "launch.count@1", params: { keyPrefix: "a", occurrence: 2, expected: 1 }, path: "occurrence", mentions: "occurrence" },
  { predicate: "launch.param@1", params: { selector: { key: "a" }, path: "/agent", op: "equals" }, path: "expected", mentions: "required" },
  { predicate: "launch.param@1", params: { selector: { key: "a" }, path: "agent", op: "exists" }, path: "path", mentions: "RFC6901" },
  { predicate: "launch.param@1", params: { selector: { key: " " }, path: "", op: "exists" }, path: "selector.key", mentions: "non-empty" },
  { predicate: "launch.param@1", params: { selector: { key: "a" }, path: "/x", op: "matches" }, path: "op", mentions: "must be one of" },
  { predicate: "launch.text@1", params: { selector: { key: "a" }, source: "task" }, mentions: "at least one of" },
  { predicate: "launch.text@1", params: { selector: { key: "a" }, source: "stdout", contains: ["x"] }, path: "source", mentions: "one of" },
  { predicate: "launch.text@1", params: { selector: { key: "a" }, source: "task", contains: ["x".repeat(513)] }, path: "contains[0]", mentions: "512" },
  {
    predicate: "launch.text@1",
    params: { selector: { key: "a" }, source: "task", contains: Array.from({ length: 33 }, () => "x") },
    path: "contains",
    mentions: "32",
  },
  { predicate: "launch.task.json@1", params: { selector: { key: "a" }, marker: "", path: "", op: "exists" }, path: "marker", mentions: "non-empty" },
  { predicate: "launch.task.json@1", params: { selector: { key: "a" }, marker: "A\nB", path: "", op: "exists" }, path: "marker", mentions: "single line" },
  { predicate: "result.field@1", params: { path: "/ok", op: "length", expected: "3" }, path: "expected", mentions: "non-negative integer" },
  { predicate: "result.field@1", params: { path: "/ok", op: "equals" }, path: "expected", mentions: "required" },
  { predicate: "dispatch.shape@1", params: { task: "string", forbidParams: [] }, path: "task", mentions: "one of" },
  { predicate: "dispatch.shape@1", params: { task: "non-empty-string", forbidParams: "task" }, path: "forbidParams", mentions: "array" },
  { predicate: "output.bindings@1", params: { expected: ["relative/path"] }, path: "expected[0]", mentions: "absolute" },
  { predicate: "launch.before@1", params: { earlier: { key: "a" } }, path: "later", mentions: "required" },
  {
    predicate: "launch.declarations@1",
    params: { participants: [{ key: "a", role: "boss", agent: "worker", writes: [] }] },
    path: "participants[0].role",
    mentions: "one of",
  },
  {
    predicate: "writes.no_overlap@1",
    params: { participants: [{ key: "a", role: "writer", agent: "worker" }] },
    path: "participants[0].writes",
    mentions: "required",
  },
  { predicate: "writes.no_overlap@1", params: {}, path: "participants", mentions: "required" },
];

test("every invalid-params fixture is refused at compile time, naming its field path", () => {
  for (const item of INVALID) {
    const result = compileCheckSpecs([{ id: "c", predicate: item.predicate, params: item.params }]);
    assert.equal(result.ok, false, `${item.predicate} ${JSON.stringify(item.params)} must not compile`);
    if (result.ok) continue;
    const invalid = result.issues.filter((issue) => issue.code === "invalid-params");
    assert.ok(invalid.length > 0, `${item.predicate} must be refused as invalid-params, saw ${JSON.stringify(result.issues)}`);
    assert.deepEqual(
      [...new Set(result.issues.map((issue) => issue.checkIndex))],
      [0],
      "every issue must address the authored check index",
    );
    if (item.path !== undefined) {
      assert.ok(
        invalid.some((issue) => issue.path === item.path),
        `${item.predicate} must name path '${item.path}', saw ${JSON.stringify(invalid.map((issue) => issue.path))}`,
      );
    }
    const message = invalid.map((issue) => issue.message).join(" | ");
    assert.ok(message.includes(item.mentions), `${item.predicate} refusal must mention '${item.mentions}': ${message}`);
    assert.ok(message.includes(item.predicate), "the refusal must echo the authored predicate text");
  }
});

test("unknown predicates and unknown versions are refused with their own codes", () => {
  const unknown = compileCheckSpecs([{ id: "c", predicate: "launch.nope@1", params: {} }]);
  assert.equal(unknown.ok, false);
  if (!unknown.ok) {
    assert.equal(unknown.issues[0]?.code, "unknown-predicate");
    assert.equal(unknown.issues[0]?.path, "predicate");
    assert.equal(unknown.issues[0]?.predicate, "launch.nope@1");
  }

  const version = compileCheckSpecs([{ id: "c", predicate: "launch.count@2", params: { key: "a", expected: 1 } }]);
  assert.equal(version.ok, false);
  if (!version.ok) assert.equal(version.issues[0]?.code, "unknown-version");
});

test("compilation is atomic: one broken check compiles none of them", () => {
  const result = compileCheckSpecs([
    { id: "ok", predicate: "launch.count@1", params: { key: "lane-a", expected: 1 } },
    { id: "bad", predicate: "launch.text@1", params: { selector: { key: "a" }, source: "task" } },
  ]);
  assert.equal(result.ok, false);
  assert.equal("checks" in result, false, "a failed compile must not hand back a partial list");
  if (!result.ok) {
    assert.deepEqual([...new Set(result.issues.map((issue) => issue.checkIndex))], [1]);
    assert.equal(result.issues[0]?.checkId, "bad");
  }
});

test("duplicate check ids and malformed records are named check-level refusals", () => {
  const valid = { predicate: "launch.count@1", params: { key: "a", expected: 0 } };
  const duplicate = compileCheckSpecs([{ id: "dup", ...valid }, { id: "dup", ...valid }]);
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) {
    assert.equal(duplicate.issues[0]?.code, "duplicate-check-id");
    assert.equal(duplicate.issues[0]?.checkIndex, 1);
  }

  const notAnArray = compileCheckSpecs({ checks: [] });
  assert.equal(notAnArray.ok, false);
  if (!notAnArray.ok) {
    assert.equal(notAnArray.issues[0]?.code, "invalid-check");
    assert.equal(notAnArray.issues[0]?.checkIndex, -1);
  }

  const notARecord = compileCheckSpecs([null]);
  assert.equal(notARecord.ok, false);
  if (!notARecord.ok) assert.equal(notARecord.issues[0]?.code, "invalid-check");

  const noPredicate = compileCheckSpecs([{ id: "c", params: {} }]);
  assert.equal(noPredicate.ok, false);
  if (!noPredicate.ok) {
    assert.equal(noPredicate.issues[0]?.path, "predicate");
    assert.equal(noPredicate.issues[0]?.code, "invalid-check");
  }

  const emptyId = compileCheckSpecs([{ id: " ", ...valid }]);
  assert.equal(emptyId.ok, false);
  if (!emptyId.ok) assert.equal(emptyId.issues[0]?.path, "id");
});

test("a check without an id gets a stable derived id, and valid checks carry their identity", () => {
  const result = compileChecks([{ predicate: "launch.count@1", params: { key: "lane-a", expected: 0 } }]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.checks.length, 1);
  assert.equal(result.checks[0]?.checkId, "check-1");
  assert.equal(result.checks[0]?.predicate, "launch.count@1");
  assert.equal(result.checks[0]?.spec.name, "launch.count");
});

test("invalid params are refused by the type checker before any runtime path sees them", () => {
  const valid: CheckSpec = { id: "c", predicate: "launch.count@1", params: { key: "lane-a", expected: 1 } };
  assert.equal(valid.predicate, "launch.count@1");
  // @ts-expect-error expected is a count, not a string
  const wrongType: CheckSpec = { predicate: "launch.count@1", params: { key: "lane-a", expected: "1" } };
  // @ts-expect-error expected is required for equals
  const missingExpected: CheckSpec = { predicate: "launch.param@1", params: { selector: { key: "a" }, path: "/x", op: "equals" } };
  // @ts-expect-error exists must not carry an expected value
  const forbiddenExpected: CheckSpec = { predicate: "result.field@1", params: { path: "/x", op: "exists", expected: 1 } };
  // @ts-expect-error key and keyPrefix are mutually exclusive
  const both: CheckSpec = { predicate: "launch.count@1", params: { key: "a", keyPrefix: "b", expected: 1 } };
  // @ts-expect-error an unpublished predicate identity is not a check
  const unknown: CheckSpec = { predicate: "launch.nope@1", params: {} };
  // @ts-expect-error a text check needs a source
  const noSource: CheckSpec = { predicate: "launch.text@1", params: { selector: { key: "a" }, contains: ["x"] } };
  void [wrongType, missingExpected, forbiddenExpected, both, unknown, noSource];
});
