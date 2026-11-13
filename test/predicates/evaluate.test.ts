/**
 * The failed/error boundary and evaluation order (#39 Q5, Resolution section 4).
 *
 * - a violated invariant is `failed`, and every check still runs, in authored order;
 * - only a fault *inside* the evaluator is `error`, and the message names the
 *   predicate so a registry defect can never be read as an incident;
 * - messages stay bounded: a long task is evidence, not something to dump into a
 *   report.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { compileCheckSpecs, compileChecks, evaluateChecks } from "../../src/predicates/index.ts";
import { CHECK_MESSAGE_LIMIT } from "../../src/predicates/evaluate.ts";
import { PREDICATE_SPECS, createRegistry } from "../../src/predicates/registry.ts";
import type { PredicateSpec } from "../../src/predicates/types.ts";
import { call, evidenceOf, failure, launchedWithTask, passed, runCheck } from "./fixtures.ts";

test("every check runs, in authored order, even after a failure", () => {
  const compiled = compileChecks([
    { id: "first", predicate: "launch.count@1", params: { key: "lane-a", expected: 2 } },
    { id: "second", predicate: "launch.count@1", params: { key: "lane-a", expected: 1 } },
    { id: "third", predicate: "launch.count@1", params: { key: "lane-a", expected: 3 } },
  ]);
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;
  const records = evaluateChecks(compiled.checks, evidenceOf({ calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 })] }));
  assert.deepEqual(
    records.map((record) => `${record.checkId}:${record.status}`),
    ["first:failed", "second:passed", "third:failed"],
  );
  assert.deepEqual(
    records.map((record) => record.predicate),
    ["launch.count@1", "launch.count@1", "launch.count@1"],
  );
});

test("an evidence problem is failed, never error", () => {
  const record = runCheck("launch.count@1", { key: "lane-a", expected: 1 }, evidenceOf({ calls: [] }));
  failure(record);
  assert.notEqual(record.status, "error");
});

test("a fault inside the evaluator is error, and it names the predicate", () => {
  const [countSpec] = PREDICATE_SPECS.filter((spec) => spec.name === "launch.count");
  assert.ok(countSpec !== undefined);
  const failing = {
    ...countSpec,
    evaluate: () => {
      throw new TypeError("evaluator blew up");
    },
  } as PredicateSpec;
  const registry = createRegistry([failing]);
  const compiled = compileCheckSpecs([{ id: "c", predicate: "launch.count@1", params: { key: "a", expected: 1 } }], registry);
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;
  const [record] = evaluateChecks(compiled.checks, evidenceOf({ calls: [] }));
  assert.ok(record !== undefined);
  assert.equal(record.status, "error");
  assert.match(record.message ?? "", /launch\.count@1/);
  assert.match(record.message ?? "", /internal/);
  assert.equal(record.locator?.kind, "check");
});

test("a failure message is bounded and never dumps the task text", () => {
  const secret = "S".repeat(4000);
  const evidence = evidenceOf({ calls: [launchedWithTask("lane-a", `${secret} unique tail`)] });
  const message = failure(
    runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", contains: ["NEVER_PRESENT"] }, evidence),
  );
  assert.ok(message.length <= CHECK_MESSAGE_LIMIT + 3, `message must stay bounded, saw ${message.length}`);
  assert.equal(message.includes(secret), false, "the message must not dump the task");
  assert.match(message, /NEVER_PRESENT/);
});

test("a passing check carries the predicate identity and no message", () => {
  const evidence = evidenceOf({
    calls: [call({ key: "lane-a", params: { task: "a" }, openedAt: 1, settledAt: 2, result: { ok: true, output: "/mnt/tmp/run/lane-a.md" } })],
  });
  const record = runCheck("output.bindings@1", {}, evidence);
  passed(record);
  assert.equal(record.message, undefined);
});

test("a check with no evidence at all fails instead of passing vacuously", () => {
  failure(runCheck("dispatch.shape@1", { task: "non-empty-string", forbidParams: [] }, evidenceOf({ calls: [] })));
  failure(runCheck("output.bindings@1", {}, evidenceOf({ calls: [] })));
});
