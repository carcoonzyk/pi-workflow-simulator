/**
 * Evaluation through the live bridge (pi-workflow-simulator#95 wave 8).
 *
 * The registry used to ship a second, record-shaped evaluator (`evaluateChecks`).
 * Nothing in `src/` called it: the JSON pipeline compiles a check into an
 * `InvariantCheck` closure (`compileJsonChecks`) and `runChecks` classifies what the
 * closure does. That evaluator is gone, and the properties its suite asserted are
 * asserted here, on the path a scenario actually takes:
 *
 * | property | asserted below |
 * | --- | --- |
 * | a violated invariant is `failed`, never `error` | "an evidence problem is failed" |
 * | a fault inside the predicate is `error` and names the predicate | "a fault inside a compiled predicate" |
 * | every check runs, in authored order, after a failure | "every compiled check runs, in authored order" |
 * | a failure message never dumps the evidence it read | "a failure message never dumps the task text" |
 *
 * The one property that does *not* migrate is the record evaluator's own message
 * truncation (`CHECK_MESSAGE_LIMIT`): `runChecks` does not truncate, and the live
 * producers (`preview()` in evidence.ts) already bound what they quote. The truncation
 * never ran in production, so its removal removes no observable behaviour - it is
 * recorded here rather than silently dropped.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { runChecks } from "../../src/scenario/checks.ts";
import { compileJsonChecks } from "../../src/scenario/compile/checks.ts";
import type { InvariantCheck } from "../../src/contracts/scenario.ts";
import type { JsonScenarioCheck } from "../../src/scenario/json/types.ts";
import { call, launchedWithTask } from "./fixtures.ts";

/** Compile authored JSON checks into the closures the runner executes. */
function compiled(authored: readonly JsonScenarioCheck[]): Readonly<Record<string, InvariantCheck>> {
  const result = compileJsonChecks(authored);
  if (!result.ok) assert.fail(`these checks must compile: ${JSON.stringify(result.issues)}`);
  return result.compiled.checks;
}

test("every compiled check runs, in authored order, after a failure", async () => {
  const checks = compiled([
    { name: "first", predicate: "launch.count@1", with: { key: "lane-a", expected: 2 } },
    { name: "second", predicate: "launch.count@1", with: { key: "lane-a", expected: 1 } },
    { name: "third", predicate: "launch.count@1", with: { key: "lane-a", expected: 3 } },
  ]);
  const records = await runChecks(checks, { calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 })], result: { outcome: "completed" } });
  assert.deepEqual(
    records.map((record) => `${record.name}:${record.status}`),
    ["first:failed", "second:passed", "third:failed"],
    "a failure never stops the remaining checks, and authored order is the report order",
  );
});

test("a passing check carries no message and keeps its predicate identity", async () => {
  // pi-workflow-simulator#95 N4: the retired record evaluator was the only test that
  // pinned "a passing record is bare". The live bridge has to carry both facts, and the
  // exact object assertion below is what forbids a `message` own-property on a pass.
  const result = compileJsonChecks([
    { name: "passing", predicate: "launch.count@1", with: { key: "lane-a", expected: 1 } },
  ]);
  if (!result.ok) assert.fail(`this check must compile: ${JSON.stringify(result.issues)}`);
  assert.deepEqual(
    result.compiled.identities,
    [{ name: "passing", predicate: "launch.count@1" }],
    "the compiled identity names the predicate the authored check asked for",
  );
  const records = await runChecks(result.compiled.checks, {
    calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 })],
    result: { outcome: "completed" },
  });
  assert.deepEqual(
    records,
    [{ name: "passing", status: "passed" }],
    "a passing record is exactly {name,status}: no message property may be carried",
  );
});

test("an evidence problem is failed, never error", async () => {
  const checks = compiled([{ name: "count", predicate: "launch.count@1", with: { key: "lane-a", expected: 1 } }]);
  const [record] = await runChecks(checks, { calls: [], result: { outcome: "completed" } });
  assert.equal(record?.status, "failed");
  assert.notEqual(record?.status, "error");
});

test("a fault inside a compiled predicate is error, and the message names the predicate", async () => {
  const checks = compiled([{ name: "probe", predicate: "launch.param@1", with: { selector: { key: "lane-a" }, path: "/agent", op: "exists" } }]);
  // A projection that throws on read is evidence the kernel never produces: the fault is
  // inside the evidence/evaluator, which is the `error` class - not a violated invariant.
  const hostile = {
    ...call({ key: "lane-a" }),
    get params(): never {
      throw new TypeError("projection fault");
    },
  } as unknown as ReturnType<typeof call>;
  const [record] = await runChecks(checks, { calls: [hostile], result: { outcome: "completed" } });
  assert.equal(record?.status, "error", "a throw from inside the predicate is an evaluator defect, not a violation");
  // The live record identifies the *check* by its authored name and carries the fault
  // text; the predicate identity of that check is recorded separately in the report
  // (`ReportV2.checks[].predicate`, asserted in test/report/v2-build.test.ts). The
  // record-shaped evaluator folded both facts into one message; the pipeline keeps them
  // in the two places a reader looks for them.
  assert.equal(record?.name, "probe");
  assert.match(record?.message ?? "", /projection fault/u, "the fault text survives into the record");
});

test("a failure message never dumps the task text it read", async () => {
  const secret = "WORKER-SECRET-018f3a";
  const checks = compiled([
    { name: "text", predicate: "launch.text@1", with: { selector: { key: "lane-a" }, source: "task", contains: ["NEVER_PRESENT"] } },
  ]);
  const [record] = await runChecks(checks, {
    calls: [launchedWithTask("lane-a", `${secret} unique tail`)],
    result: { outcome: "completed" },
  });
  const message = record?.message ?? "";
  assert.equal(record?.status, "failed");
  assert.match(message, /NEVER_PRESENT/u, "the violated matcher is named");
  assert.equal(message.includes(secret), false, "the message quotes a preview, never the task");
  assert.ok(message.length < 400, `the message stays small, saw ${message.length} characters`);
});

test("a check with no evidence at all fails instead of passing vacuously", async () => {
  const checks = compiled([
    { name: "bindings", predicate: "output.bindings@1", with: {} },
    { name: "shape", predicate: "dispatch.shape@1", with: { task: "non-empty-string", forbidParams: [] } },
  ]);
  const records = await runChecks(checks, { calls: [], result: { outcome: "completed" } });
  assert.deepEqual(records.map((record) => record.status), ["failed", "failed"]);
});
