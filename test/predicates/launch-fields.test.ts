/**
 * `launch.param` and `launch.task.json` (#39 Q3/Q4/Q7).
 *
 * `launch.task.json` carries the R5 rule: only the JSON after the **last** marker
 * counts, so a target that quotes an earlier ledger verbatim cannot make a stale
 * copy look current. The "last marker" leg below reads 'stale' as the current
 * value; a first-marker implementation reds it immediately.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { call, evidenceOf, failure, launchedWithTask, passed, runCheck } from "./fixtures.ts";

const MARKER = "RESUME_LEDGER: ";

/** R5 shape: a real ledger, then an older copy quoted further down the prompt. */
function taskWithTwoLedgers(): string {
  return [
    "worker: continue from the ledger below",
    `${MARKER}[{"lane":"lane-a","ok":true,"output":"R5_LANE_A"}]`,
    "the operator also pasted an older copy:",
    `${MARKER}[{"lane":"stale","ok":false}]`,
    "trailing prose the target added",
  ].join("\n");
}

test("launch.param asserts over a launch's raw params with the shared FieldAssertion", async () => {
  const evidence = evidenceOf({
    calls: [
      call({
        key: "lane-a",
        params: { task: "do the thing", agent: "worker", args: { lanes: ["a", "b"] } },
        openedAt: 1,
        settledAt: 2,
      }),
    ],
  });
  passed(await runCheck("launch.param@1", { selector: { key: "lane-a" }, path: "/agent", op: "equals", expected: "worker" }, evidence));
  passed(await runCheck("launch.param@1", { selector: { key: "lane-a" }, path: "/args/lanes", op: "length", expected: 2 }, evidence));
  passed(await runCheck("launch.param@1", { selector: { key: "lane-a" }, path: "/timeout", op: "absent" }, evidence));
  const message = failure(
    await runCheck("launch.param@1", { selector: { key: "lane-a" }, path: "/agent", op: "equals", expected: "reviewer" }, evidence),
  );
  assert.match(message, /lane-a@1/);
  assert.match(message, /\/agent/);
});

test("launch.param names a missing launch and lists what did launch", async () => {
  const evidence = evidenceOf({ calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 })] });
  const message = failure(await runCheck("launch.param@1", { selector: { key: "lane-b" }, path: "/agent", op: "exists" }, evidence));
  assert.match(message, /no actual launch matches lane-b@1/);
  assert.match(message, /lane-a@1/);
});

test("launch.task.json reads the JSON after the last marker only", async () => {
  const evidence = evidenceOf({ calls: [launchedWithTask("lane-b", taskWithTwoLedgers())] });
  passed(await runCheck("launch.task.json@1", { selector: { key: "lane-b" }, marker: MARKER, path: "/0/lane", op: "equals", expected: "stale" }, evidence));
  const stale = failure(
    await runCheck("launch.task.json@1", { selector: { key: "lane-b" }, marker: MARKER, path: "/0/lane", op: "equals", expected: "lane-a" }, evidence),
  );
  assert.match(stale, /not-equal|is not equal/, "the quoted older ledger must not be read as the current one");
  passed(await runCheck("launch.task.json@1", { selector: { key: "lane-b" }, marker: MARKER, path: "/0/ok", op: "equals", expected: false }, evidence));
});

test("launch.task.json reads exactly one line, so a multi-line body is malformed", async () => {
  const evidence = evidenceOf({ calls: [launchedWithTask("lane-b", `${MARKER}\n{"lane":"a"}\n`)] });
  const message = failure(
    await runCheck("launch.task.json@1", { selector: { key: "lane-b" }, marker: MARKER, path: "/lane", op: "equals", expected: "a" }, evidence),
  );
  assert.match(message, /malformed JSON/);
});

test("a missing marker and malformed JSON fail; neither becomes an evaluator error", async () => {
  const noMarker = evidenceOf({ calls: [launchedWithTask("lane-b", "no ledger here at all")] });
  const missing = failure(
    await runCheck("launch.task.json@1", { selector: { key: "lane-b" }, marker: MARKER, path: "/0", op: "exists" }, noMarker),
  );
  assert.match(missing, /carried no .*RESUME_LEDGER/);

  const malformed = evidenceOf({ calls: [launchedWithTask("lane-b", `${MARKER}{not json`)] });
  const message = failure(
    await runCheck("launch.task.json@1", { selector: { key: "lane-b" }, marker: MARKER, path: "/x", op: "exists" }, malformed),
  );
  assert.match(message, /malformed JSON/);

  const truncated = evidenceOf({ calls: [launchedWithTask("lane-b", `prose ${MARKER}`)] });
  const empty = failure(await runCheck("launch.task.json@1", { selector: { key: "lane-b" }, marker: MARKER, path: "/x", op: "exists" }, truncated));
  assert.match(empty, /malformed JSON/);
});

test("a task that is not a string is a failed check, not a thrown TypeError", async () => {
  const evidence = evidenceOf({ calls: [launchedWithTask("lane-b", ["not", "a", "string"])] });
  const message = failure(
    await runCheck("launch.task.json@1", { selector: { key: "lane-b" }, marker: MARKER, path: "/x", op: "exists" }, evidence),
  );
  assert.match(message, /a string/, "the message names the shape it needed");
  assert.match(message, /array/);
});
