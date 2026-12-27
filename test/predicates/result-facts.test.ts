/**
 * `result.field`, `dispatch.shape` and `output.bindings` (#39 Q7).
 *
 * Three separate seams:
 * - a rejected run has no result value, so every operation except `absent` fails;
 * - `dispatch.shape` scans *every* launch and reports every violation, including
 *   an array `task` (the shape that silently stringified before);
 * - output bindings are lexical: non-empty, absolute, unique after normalization.
 *   The simulator never calls realpath, so "unique" is a string fact.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { call, completed, evidenceOf, failure, passed, rejectedResult, runCheck } from "./fixtures.ts";

test("result.field reads the target's returned value", async () => {
  const evidence = evidenceOf({ result: completed({ ok: true, lanes: ["lane-a", "lane-b"] }) });
  passed(await runCheck("result.field@1", { path: "/ok", op: "equals", expected: true }, evidence));
  passed(await runCheck("result.field@1", { path: "/lanes", op: "length", expected: 2 }, evidence));
  passed(await runCheck("result.field@1", { path: "/error", op: "absent" }, evidence));
  const message = failure(await runCheck("result.field@1", { path: "/ok", op: "equals", expected: false }, evidence));
  assert.match(message, /\/ok/);
});

test("a rejected run has no value: exists fails, absent holds", async () => {
  const evidence = evidenceOf({ result: rejectedResult() });
  const message = failure(await runCheck("result.field@1", { path: "/ok", op: "exists" }, evidence));
  assert.match(message, /no result value/);
  passed(await runCheck("result.field@1", { path: "/ok", op: "absent" }, evidence));
  passed(await runCheck("result.field@1", { path: "", op: "exists" }, evidenceOf({ result: completed(null) })), "null is a value");
});

test("dispatch.shape scans every launch and names each violation", async () => {
  const evidence = evidenceOf({
    calls: [
      call({ key: "lane-a", params: { task: "fine", agent: "worker" }, openedAt: 1, settledAt: 2 }),
      call({ key: "lane-b", params: { task: ["array", "task"] }, openedAt: 3, settledAt: 4 }),
      call({ key: "integrate", params: { task: "   " }, openedAt: 5, settledAt: 6 }),
    ],
  });
  const message = failure(await runCheck("dispatch.shape@1", { task: "non-empty-string", forbidParams: ["timeoutMs"] }, evidence));
  assert.match(message, /lane-b@1/);
  assert.match(message, /integrate@1/);
  assert.match(message, /array/);
  assert.match(message, /non-empty string/);
});

test("dispatch.shape forbids named params on any launch", async () => {
  const evidence = evidenceOf({
    calls: [
      call({ key: "lane-a", params: { task: "fine" }, openedAt: 1, settledAt: 2 }),
      call({ key: "lane-b", params: { task: "fine too", timeoutMs: 10 }, openedAt: 3, settledAt: 4 }),
    ],
  });
  const message = failure(await runCheck("dispatch.shape@1", { task: "non-empty-string", forbidParams: ["timeoutMs"] }, evidence));
  assert.match(message, /lane-b@1/);
  assert.match(message, /timeoutMs/);
  passed(await runCheck("dispatch.shape@1", { task: "non-empty-string", forbidParams: ["timeoutMs"] }, evidenceOf({ calls: [call({ key: "lane-a", params: { task: "ok" } })] })));
});

test("dispatch.shape refuses to pass vacuously on a run with no launches", async () => {
  const message = failure(await runCheck("dispatch.shape@1", { task: "non-empty-string", forbidParams: [] }, evidenceOf({ calls: [] })));
  assert.match(message, /no launches/);
});

test("output.bindings requires non-empty absolute paths, unique after normalization", async () => {
  const valid = evidenceOf({
    calls: [
      call({ key: "lane-a", params: { task: "a" }, openedAt: 1, settledAt: 2, result: { ok: true, output: "/mnt/tmp/run/lane-a.md" } }),
      call({ key: "lane-b", params: { task: "b" }, openedAt: 3, settledAt: 4, result: { ok: true, output: "/mnt/tmp/run/lane-b.md" } }),
    ],
  });
  passed(await runCheck("output.bindings@1", {}, valid));
  passed(
    await runCheck("output.bindings@1", { expected: ["/mnt/tmp/run/lane-a.md", "/mnt/tmp/run/lane-b.md"] }, valid),
    "expected bindings are compared in launch order",
  );
  const wrongOrder = failure(await runCheck("output.bindings@1", { expected: ["/mnt/tmp/run/lane-b.md", "/mnt/tmp/run/lane-a.md"] }, valid));
  assert.match(wrongOrder, /lane-a/);

  const duplicated = evidenceOf({
    calls: [
      call({ key: "lane-a", params: { task: "a" }, openedAt: 1, settledAt: 2, result: { ok: true, output: "/mnt/tmp/run/lane-a.md" } }),
      call({ key: "lane-b", params: { task: "b" }, openedAt: 3, settledAt: 4, result: { ok: true, output: "/mnt/tmp/run/./lane-a.md" } }),
    ],
  });
  const duplicateMessage = failure(await runCheck("output.bindings@1", {}, duplicated));
  assert.match(duplicateMessage, /lane-a\.md/);
  assert.match(duplicateMessage, /twice|duplicate/);
});

test("output.bindings refuses a relative, empty or non-string output", async () => {
  const relative = evidenceOf({
    calls: [call({ key: "lane-a", params: { task: "a" }, openedAt: 1, settledAt: 2, result: { ok: true, output: "run/lane-a.md" } })],
  });
  assert.match(failure(await runCheck("output.bindings@1", {}, relative)), /absolute/);

  const empty = evidenceOf({
    calls: [call({ key: "lane-a", params: { task: "a" }, openedAt: 1, settledAt: 2, result: { ok: true, output: "   " } })],
  });
  assert.match(failure(await runCheck("output.bindings@1", {}, empty)), /empty/);

  const notString = evidenceOf({
    calls: [call({ key: "lane-a", params: { task: "a" }, openedAt: 1, settledAt: 2, result: { ok: true, output: 7 } })],
  });
  assert.match(failure(await runCheck("output.bindings@1", {}, notString)), /a string/);

  const pending = evidenceOf({
    calls: [call({ key: "lane-a", params: { task: "a" }, openedAt: 1, settledAt: null, outcome: "pending" })],
  });
  assert.match(failure(await runCheck("output.bindings@1", {}, pending)), /no output/);
});
