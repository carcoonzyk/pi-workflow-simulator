/**
 * `launch.text` (#39 Q4/Q8).
 *
 * The predicate reads exactly one of two documents - the launch's `task` or its
 * child `output` - and every matcher must be reported, not just the first. Text is
 * case-sensitive, wildcards are `*`-only and cross line breaks, and a non-string
 * task/output is a failed check with the shape named (never a thrown TypeError).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { call, evidenceOf, failure, launchedWithTask, passed, runCheck } from "./fixtures.ts";

const TASK = "FIX internal/server/handler.go\nRUN go test ./...\nDO NOT touch internal/server/pool/cooldown.go";

function taskEvidence(): ReturnType<typeof evidenceOf> {
  return evidenceOf({ calls: [launchedWithTask("lane-a", TASK, { agent: "worker" })] });
}

test("launch.text matches literals on the task, case-sensitively", async () => {
  passed(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", contains: ["internal/server/handler.go"] }, taskEvidence()));
  passed(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", notContains: ["cooldown.go\nWRITE"] }, taskEvidence()));
  const missing = failure(
    await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", contains: ["DO NOT touch cooldown"] }, taskEvidence()),
  );
  assert.match(missing, /violates/);
  assert.match(missing, /contains/);
  const caseSensitive = failure(
    await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", contains: ["fix internal"] }, taskEvidence()),
  );
  assert.match(caseSensitive, /violates/);
  const forbidden = failure(
    await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", notContains: ["cooldown.go"] }, taskEvidence()),
  );
  assert.match(forbidden, /notContains/);
});

test("launch.text wildcards are deterministic and cross line breaks", async () => {
  passed(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", wildcards: ["FIX *handler.go*"] }, taskEvidence()));
  passed(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", wildcards: ["*RUN go test*cooldown.go*"] }, taskEvidence()));
  const dotIsLiteral = failure(
    await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", wildcards: ["FIX internal/server/handler.go\nRUN go test ./.."] }, taskEvidence()),
  );
  assert.match(dotIsLiteral, /violates/, "./.. is a literal, so it must not match ./...");
  passed(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", notWildcards: ["*oracle*"] }, taskEvidence()));
  const forbiddenWildcard = failure(
    await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", notWildcards: ["*cooldown*"] }, taskEvidence()),
  );
  assert.match(forbiddenWildcard, /notWildcards/);
});

test("every violated matcher is reported, not just the first", async () => {
  const message = failure(
    await runCheck(
      "launch.text@1",
      {
        selector: { key: "lane-a" },
        source: "task",
        contains: ["never appears one", "never appears two"],
        wildcards: ["*also*missing*"],
      },
      taskEvidence(),
    ),
  );
  assert.match(message, /3 assertion/);
  assert.match(message, /never appears one/);
  assert.match(message, /never appears two/);
  assert.match(message, /also\*missing/);
});

test("launch.text reads the child output when asked, and refuses a launch that produced none", async () => {
  const fulfilled = evidenceOf({
    calls: [call({ key: "lane-a", params: { task: "t" }, openedAt: 1, settledAt: 2, result: { ok: true, output: "R6_LANE_A_COOLDOWN_WRITTEN" } })],
  });
  passed(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "output", contains: ["COOLDOWN"] }, fulfilled));
  const pending = evidenceOf({ calls: [call({ key: "lane-a", params: { task: "t" }, openedAt: 1, settledAt: null, outcome: "pending" })] });
  const message = failure(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "output", contains: ["x"] }, pending));
  assert.match(message, /ended pending/);
  assert.match(message, /no output/);

  const rejected = evidenceOf({ calls: [call({ key: "lane-a", params: { task: "t" }, openedAt: 1, settledAt: 2, outcome: "rejected" })] });
  const rejectedMessage = failure(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "output", contains: ["x"] }, rejected));
  assert.match(rejectedMessage, /ended rejected/);
});

test("a non-string output or task is a failed check that names the shape", async () => {
  const arrayOutput = evidenceOf({
    calls: [call({ key: "lane-a", params: { task: "t" }, openedAt: 1, settledAt: 2, result: { ok: true, output: ["a", "b"] } })],
  });
  const outputMessage = failure(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "output", contains: ["a"] }, arrayOutput));
  assert.match(outputMessage, /array/);
  assert.match(outputMessage, /a string/);

  const arrayTask = evidenceOf({ calls: [launchedWithTask("lane-a", ["t1", "t2"])] });
  const taskMessage = failure(await runCheck("launch.text@1", { selector: { key: "lane-a" }, source: "task", contains: ["t1"] }, arrayTask));
  assert.match(taskMessage, /array/);
});
