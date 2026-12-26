/**
 * The three predicates admitted by W9/oracle2 (pi-workflow-simulator#39 comment
 * 9661; construction ruling `#63` decision record): `launch.lifecycle@1`,
 * `launch.result@1` and `run.execution@1`.
 *
 * Every assertion here goes through the real pipeline (`compileCheckSpecs` ->
 * `compileJsonChecks`/`runChecks`), so a predicate that is not registered is refused
 * at compile time with its own name - which is exactly the TDD red this file starts
 * from.
 *
 * The two cross-predicate guards at the bottom are the permanent teeth against the
 * failure mode that made the eleven-predicate registry look stronger than it was:
 * `result.field { op: "absent" }` answers "no own property at this path", never
 * "the run produced no value".
 */
import test from "node:test";
import assert from "node:assert/strict";
import { compileCheckSpecs, type CompileIssue } from "../../src/predicates/index.ts";
import { call, completed, evidenceOf, failure, passed, rejectedResult, runCheck } from "./fixtures.ts";

/** Compile one check and return the refusals; an accepted check yields none. */
function refusals(predicate: string, params: unknown): readonly CompileIssue[] {
  const compiled = compileCheckSpecs([{ id: "probe", predicate, params }]);
  return compiled.ok ? [] : compiled.issues;
}

function refusalAt(predicate: string, params: unknown): CompileIssue {
  const issues = refusals(predicate, params);
  assert.ok(issues.length > 0, `${predicate} must refuse ${JSON.stringify(params)}`);
  const [first] = issues;
  assert.ok(first !== undefined);
  return first;
}

// ---------------------------------------------------------------- launch.lifecycle@1

test("launch.lifecycle@1 positive: fulfilled and pending lifecycle facets", async () => {
  const evidence = evidenceOf({
    calls: [
      call({ key: "lane-a", openedAt: 1, settledAt: 2, result: { ok: true, output: "done" } }),
      call({ key: "lane-b", openedAt: 3, settledAt: null, outcome: "pending" }),
      call({ key: "lane-c", openedAt: 4, settledAt: 5, outcome: "rejected", result: undefined }),
    ],
  });
  passed(await runCheck("launch.lifecycle@1", { selector: { key: "lane-a" }, outcome: "fulfilled", settled: true, result: "exists" }, evidence));
  passed(await runCheck("launch.lifecycle@1", { selector: { key: "lane-b" }, outcome: "pending", settled: false, result: "absent" }, evidence));
  passed(await runCheck("launch.lifecycle@1", { selector: { key: "lane-c" }, outcome: "rejected", settled: true, result: "absent" }, evidence));
});

test("launch.lifecycle@1 negative: outcome, settlement and own-result mismatches fail independently", async () => {
  const pendingEvidence = evidenceOf({ calls: [call({ key: "lane-b", openedAt: 3, settledAt: null, outcome: "pending" })] });

  const outcomeMessage = failure(
    await runCheck("launch.lifecycle@1", { selector: { key: "lane-b" }, outcome: "fulfilled", settled: false, result: "absent" }, pendingEvidence),
  );
  assert.match(outcomeMessage, /outcome/);
  assert.match(outcomeMessage, /pending/);

  const settledMessage = failure(
    await runCheck("launch.lifecycle@1", { selector: { key: "lane-b" }, outcome: "pending", settled: true, result: "absent" }, pendingEvidence),
  );
  assert.match(settledMessage, /settled/);

  // A fulfilled launch keeps its child result; claiming it absent is a third, separate failure.
  const settledEvidence = evidenceOf({ calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2, result: { ok: true } })] });
  const resultMessage = failure(
    await runCheck("launch.lifecycle@1", { selector: { key: "lane-a" }, outcome: "fulfilled", settled: true, result: "absent" }, settledEvidence),
  );
  assert.match(resultMessage, /result/);

  // Settlement is read from the event, never inferred from the outcome.
  const liar = evidenceOf({ calls: [{ ...call({ key: "lane-a" }), outcome: "fulfilled", settledAt: null }] });
  const inferred = failure(
    await runCheck("launch.lifecycle@1", { selector: { key: "lane-a" }, outcome: "fulfilled", settled: true, result: "exists" }, liar),
  );
  assert.match(inferred, /settled/);
});

test("launch.lifecycle@1 missing: an unknown actual-launch selector fails", async () => {
  const evidence = evidenceOf({ calls: [call({ key: "lane-a" })] });
  const message = failure(
    await runCheck("launch.lifecycle@1", { selector: { key: "lane-z" }, outcome: "pending", settled: false, result: "absent" }, evidence),
  );
  assert.match(message, /no actual launch/);
  assert.match(message, /lane-a@1/);
});

test("launch.lifecycle@1 invalid-params: selector, outcome, settled and result are strict", async () => {
  const base = { selector: { key: "lane-a" }, outcome: "pending", settled: false, result: "absent" };

  const unknown = refusalAt("launch.lifecycle@1", { ...base, outcome: "settled" });
  assert.equal(unknown.code, "invalid-params");
  assert.equal(unknown.path, "outcome");

  const extra = refusalAt("launch.lifecycle@1", { ...base, extra: true });
  assert.equal(extra.code, "invalid-params");
  assert.equal(extra.path, "extra");

  const missingOutcome = refusalAt("launch.lifecycle@1", { selector: { key: "lane-a" }, settled: false, result: "absent" });
  assert.equal(missingOutcome.path, "outcome");

  const wrongSettled = refusalAt("launch.lifecycle@1", { ...base, settled: "no" });
  assert.equal(wrongSettled.path, "settled");

  const badPresence = refusalAt("launch.lifecycle@1", { ...base, result: "missing" });
  assert.equal(badPresence.path, "result");

  const badSelector = refusalAt("launch.lifecycle@1", { ...base, selector: { key: "lane-a", occurrence: 0 } });
  assert.equal(badSelector.code, "invalid-params");
  assert.match(badSelector.path, /occurrence/);
});

// ---------------------------------------------------------------- launch.result@1

test("launch.result@1 positive: reads output and non-output child fields verbatim", async () => {
  const evidence = evidenceOf({
    calls: [
      call({ key: "reviewer", openedAt: 1, settledAt: 2, result: { ok: true, output: "VERDICT: PASS", runId: "run-1" } }),
      call({ key: "worker", openedAt: 3, settledAt: 4, result: { ok: false, error: "boom" } }),
    ],
  });
  const reviewer = { key: "reviewer" };
  passed(await runCheck("launch.result@1", { selector: reviewer, path: "/output", op: "equals", expected: "VERDICT: PASS" }, evidence));
  passed(await runCheck("launch.result@1", { selector: reviewer, path: "/runId", op: "equals", expected: "run-1" }, evidence));
  passed(await runCheck("launch.result@1", { selector: reviewer, path: "/ok", op: "equals", expected: true }, evidence));
  passed(await runCheck("launch.result@1", { selector: { key: "worker" }, path: "/error", op: "equals", expected: "boom" }, evidence));
});

test("launch.result@1 negative: unequal fields and present-at-absent paths fail", async () => {
  const evidence = evidenceOf({ calls: [call({ key: "reviewer", openedAt: 1, settledAt: 2, result: { output: "VERDICT: PASS" } })] });
  const selector = { key: "reviewer" };

  const unequal = failure(await runCheck("launch.result@1", { selector, path: "/output", op: "equals", expected: "VERDICT: FAIL" }, evidence));
  assert.match(unequal, /\/output/);
  assert.match(unequal, /not equal/);

  const present = failure(await runCheck("launch.result@1", { selector, path: "/output", op: "absent" }, evidence));
  assert.match(present, /exists/);
});

test("launch.result@1 missing: missing selector or missing whole result fails even for op absent", async () => {
  const noSelector = failure(
    await runCheck("launch.result@1", { selector: { key: "ghost" }, path: "/output", op: "absent" }, evidenceOf({ calls: [] })),
  );
  assert.match(noSelector, /no actual launch/);

  const pending = evidenceOf({ calls: [call({ key: "lane-b", openedAt: 1, settledAt: null, outcome: "pending" })] });
  const absentOnPending = failure(await runCheck("launch.result@1", { selector: { key: "lane-b" }, path: "/output", op: "absent" }, pending));
  assert.match(absentOnPending, /no child result/);

  const existsOnPending = failure(await runCheck("launch.result@1", { selector: { key: "lane-b" }, path: "/output", op: "exists" }, pending));
  assert.match(existsOnPending, /no child result/);
});

test("launch.result@1 invalid-params: pointer and expected coupling are strict", async () => {
  const selector = { key: "reviewer" };

  const badPointer = refusalAt("launch.result@1", { selector, path: "output", op: "equals", expected: "x" });
  assert.equal(badPointer.code, "invalid-params");
  assert.equal(badPointer.path, "path");

  const missingExpected = refusalAt("launch.result@1", { selector, path: "/output", op: "equals" });
  assert.equal(missingExpected.path, "expected");

  const unexpectedExpected = refusalAt("launch.result@1", { selector, path: "/output", op: "absent", expected: 1 });
  assert.equal(unexpectedExpected.path, "expected");

  const badLength = refusalAt("launch.result@1", { selector, path: "/output", op: "length", expected: -1 });
  assert.equal(badLength.path, "expected");

  const badOp = refusalAt("launch.result@1", { selector, path: "/output", op: "matches", expected: "x" });
  assert.equal(badOp.path, "op");
});

// ------------------------------------------------------------------ run.execution@1

test("run.execution@1 positive: rejected error without value and completed value without error", async () => {
  passed(await runCheck("run.execution@1", { outcome: "rejected", error: "exists", value: "absent" }, evidenceOf({ result: rejectedResult() })));
  passed(await runCheck("run.execution@1", { outcome: "completed", error: "absent", value: "exists" }, evidenceOf({ result: completed({ ok: true }) })));
});

test("run.execution@1 negative: execution outcome and presence mismatches fail independently", async () => {
  const rejected = evidenceOf({ result: rejectedResult() });

  const outcomeMessage = failure(await runCheck("run.execution@1", { outcome: "completed", error: "exists", value: "absent" }, rejected));
  assert.match(outcomeMessage, /outcome/);
  assert.match(outcomeMessage, /rejected/);

  const errorMessage = failure(await runCheck("run.execution@1", { outcome: "rejected", error: "absent", value: "absent" }, rejected));
  assert.match(errorMessage, /error/);

  const valueMessage = failure(
    await runCheck("run.execution@1", { outcome: "completed", error: "absent", value: "exists" }, evidenceOf({ result: completed() })),
  );
  assert.match(valueMessage, /value/);
});

test("run.execution@1 missing: required error or value evidence absence fails", async () => {
  const message = failure(await runCheck("run.execution@1", { outcome: "rejected", error: "exists", value: "absent" }, evidenceOf({ result: completed({ ok: true }) })));
  assert.match(message, /outcome/);
});

test("run.execution@1 invalid-params: outcome and presence fields are strict", async () => {
  const base = { outcome: "completed", error: "absent", value: "exists" };

  const badOutcome = refusalAt("run.execution@1", { ...base, outcome: "pending" });
  assert.equal(badOutcome.code, "invalid-params");
  assert.equal(badOutcome.path, "outcome");

  const missingValue = refusalAt("run.execution@1", { outcome: "completed", error: "absent" });
  assert.equal(missingValue.path, "value");

  const badError = refusalAt("run.execution@1", { ...base, error: "sometimes" });
  assert.equal(badError.path, "error");

  const extra = refusalAt("run.execution@1", { ...base, verdict: "PASS" });
  assert.equal(extra.path, "verdict");
});

// ------------------------------------------------- cross-predicate guards (permanent)

test("a path-level absent never stands in for a missing result value", async () => {
  const empty = evidenceOf({ result: completed({}) });
  passed(await runCheck("result.field@1", { path: "/x", op: "absent" }, empty), "the path really is absent");
  const message = failure(await runCheck("run.execution@1", { outcome: "completed", error: "absent", value: "absent" }, empty));
  assert.match(message, /value/);
});

test("a pending launch cannot satisfy launch.result absent", async () => {
  const pending = evidenceOf({ calls: [call({ key: "lane-b", openedAt: 1, settledAt: null, outcome: "pending" })] });
  const message = failure(await runCheck("launch.result@1", { selector: { key: "lane-b" }, path: "/x", op: "absent" }, pending));
  assert.match(message, /no child result/);
});
