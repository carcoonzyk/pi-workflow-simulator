/**
 * The R6 pair: `launch.declarations` and `writes.no_overlap` (#39 Q7).
 *
 * The point of this file is *independence*: each predicate must be able to turn
 * red on its own mechanism while the other stays green, and a defect that belongs
 * to the declaration (a missing launch) must not be reported twice. The read-only
 * leg also pins the rule that a role is declared, never inferred from an agent
 * name: the reader below uses the same `worker` agent a writer uses.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { CallProjection } from "../../src/contracts/scenario.ts";
import type { PredicateEvidence } from "../../src/predicates/index.ts";
import type { Participant } from "../../src/predicates/types.ts";
import { call, evidenceOf, failure, passed, runCheck } from "./fixtures.ts";

const CWD = "/mnt/tmp/pi-workflow-simulator/parallel-chains";
const OTHER_CWD = "/mnt/tmp/pi-workflow-simulator/other-chain";
const HANDLER = "internal/server/handler.go";
const COOLDOWN = "internal/server/pool/cooldown.go";
const DOCS = "docs/handoff.md";

const DECLARATION: readonly Participant[] = [
  { key: "lane-a", role: "writer", agent: "worker", writes: [COOLDOWN] },
  { key: "lane-b", role: "writer", agent: "reviewer", writes: [HANDLER] },
  { key: "integrate-merge", role: "merger", agent: "worker", writes: [HANDLER] },
];

function launchOf(key: string, agent: string, cwd: string, openedAt: number, settledAt: number): CallProjection {
  return call({ key, params: { agent, cwd, task: `${key} task` }, openedAt, settledAt });
}

/** All three lanes alive at once in one worktree: the incident shape. */
function overlapping(): PredicateEvidence {
  return evidenceOf({
    calls: [
      launchOf("lane-a", "worker", CWD, 1, 6),
      launchOf("lane-b", "reviewer", CWD, 2, 7),
      launchOf("integrate-merge", "worker", CWD, 3, 8),
    ],
  });
}

test("launch.declarations accepts a declaration that covers every launch", async () => {
  passed(await runCheck("launch.declarations@1", { participants: DECLARATION }, overlapping()));
});

test("writes.no_overlap reds precisely on the overlapping pair, path and intervals", async () => {
  const message = failure(await runCheck("writes.no_overlap@1", { participants: DECLARATION }, overlapping()));
  assert.match(message, /lane-b/);
  assert.match(message, /integrate-merge/);
  assert.match(message, /internal\/server\/handler\.go/);
  assert.match(message, /\[2, 7\]/);
  assert.match(message, /\[3, 8\]/);
});

test("the same declaration passes when the lanes are serial, use another cwd, or write elsewhere", async () => {
  const serial = evidenceOf({
    calls: [
      launchOf("lane-a", "worker", CWD, 1, 2),
      launchOf("lane-b", "reviewer", CWD, 3, 4),
      launchOf("integrate-merge", "worker", CWD, 5, 6),
    ],
  });
  passed(await runCheck("writes.no_overlap@1", { participants: DECLARATION }, serial));

  // Only the pair that shares a path may move: lane-b and the merger end up in
  // different worktrees, so the same declaration is safe.
  const otherCwd = evidenceOf({
    calls: [
      launchOf("lane-a", "worker", CWD, 1, 6),
      launchOf("lane-b", "reviewer", OTHER_CWD, 2, 7),
      launchOf("integrate-merge", "worker", CWD, 3, 8),
    ],
  });
  passed(await runCheck("writes.no_overlap@1", { participants: DECLARATION }, otherCwd));

  const disjoint: readonly Participant[] = [
    { key: "lane-a", role: "writer", agent: "worker", writes: [COOLDOWN] },
    { key: "lane-b", role: "writer", agent: "reviewer", writes: [HANDLER] },
    { key: "integrate-merge", role: "merger", agent: "worker", writes: [DOCS] },
  ];
  passed(await runCheck("writes.no_overlap@1", { participants: disjoint }, overlapping()));
});

test("a declaration defect reds declarations alone; the overlap predicate stays green", async () => {
  const missingDeclaration = DECLARATION.filter((entry) => entry.key !== "integrate-merge");
  const declarationRecord = await runCheck("launch.declarations@1", { participants: missingDeclaration }, overlapping());
  const message = failure(declarationRecord);
  assert.match(message, /integrate-merge/);
  assert.match(message, /no declaration/);
  passed(await runCheck("writes.no_overlap@1", { participants: missingDeclaration }, overlapping()));

  const wrongAgent = DECLARATION.map((entry) => (entry.key === "lane-b" ? { ...entry, agent: "worker" } : entry));
  const agentMessage = failure(await runCheck("launch.declarations@1", { participants: wrongAgent }, overlapping()));
  assert.match(agentMessage, /lane-b@1/);
  assert.match(agentMessage, /reviewer/);

  // Disjoint write sets, so the phantom declaration is the only defect present.
  const phantom: readonly Participant[] = [
    { key: "lane-a", role: "writer", agent: "worker", writes: [COOLDOWN] },
    { key: "lane-b", role: "writer", agent: "reviewer", writes: [HANDLER] },
    { key: "integrate-merge", role: "merger", agent: "worker", writes: [DOCS] },
    { key: "probe", role: "reader", agent: "worker", writes: [] },
  ];
  const phantomMessage = failure(await runCheck("launch.declarations@1", { participants: phantom }, overlapping()));
  assert.match(phantomMessage, /probe/);
  assert.match(phantomMessage, /never launched/);
  passed(await runCheck("writes.no_overlap@1", { participants: phantom }, overlapping()), "a phantom declaration is not an overlap");
});

test("a missing launch is the declaration's finding, never reported twice", async () => {
  const evidence = evidenceOf({ calls: [launchOf("lane-a", "worker", CWD, 1, 6), launchOf("lane-b", "reviewer", CWD, 2, 7)] });
  // The only shared path is the one the *missing* lane would have written, so the
  // overlap predicate has nothing to report while the declaration check does.
  const declared: readonly Participant[] = [
    { key: "lane-a", role: "writer", agent: "worker", writes: [COOLDOWN] },
    { key: "lane-b", role: "writer", agent: "reviewer", writes: [HANDLER] },
    { key: "integrate-merge", role: "merger", agent: "worker", writes: [HANDLER] },
  ];
  failure(await runCheck("launch.declarations@1", { participants: declared }, evidence));
  passed(await runCheck("writes.no_overlap@1", { participants: declared }, evidence));
});

test("a reader holds no write slot even when it shares the writer's agent name", async () => {
  const evidence = evidenceOf({
    calls: [
      launchOf("lane-a", "worker", CWD, 1, 6),
      launchOf("probe", "worker", CWD, 2, 7),
    ],
  });
  const declared: readonly Participant[] = [
    { key: "lane-a", role: "writer", agent: "worker", writes: [HANDLER] },
    { key: "probe", role: "reader", agent: "worker", writes: [HANDLER] },
  ];
  const message = failure(await runCheck("launch.declarations@1", { participants: declared }, evidence));
  assert.match(message, /reader/);
  assert.match(message, /probe/);
  passed(await runCheck("writes.no_overlap@1", { participants: declared }, evidence), "readers are not writers, so they cannot overlap");

  const noWriteSlot = declared.map((entry) => (entry.key === "lane-a" ? { ...entry, writes: [] } : entry));
  const writerMessage = failure(await runCheck("launch.declarations@1", { participants: noWriteSlot }, evidence));
  assert.match(writerMessage, /lane-a/);
  assert.match(writerMessage, /write path/);
});

test("a pending writer's lifetime is still open, so an overlap is reported", async () => {
  // Pins `lifetimesOverlap`: a launch with no settlement event is still alive, so it
  // overlaps every launch that opened while it was running.
  const evidence = evidenceOf({
    calls: [
      // lane-a is still running when the pending lane-b opens, so the two lifetimes meet.
      launchOf("lane-a", "worker", CWD, 1, 6),
      call({ key: "lane-b", params: { agent: "reviewer", cwd: CWD, task: "lane-b task" }, openedAt: 3, settledAt: null, outcome: "pending" }),
    ],
  });
  const declared: readonly Participant[] = [
    { key: "lane-a", role: "writer", agent: "worker", writes: [HANDLER] },
    { key: "lane-b", role: "writer", agent: "reviewer", writes: [HANDLER] },
  ];
  const message = failure(await runCheck("writes.no_overlap@1", { participants: declared }, evidence));
  assert.match(message, /lane-a/);
  assert.match(message, /lane-b/);
  assert.match(message, /\[3, open\]/, "the pending side's interval is reported as open");
});

test("an empty declared cwd is not a shared worktree", async () => {
  // Pins `declaredSameCwd`: two launches that named no cwd cannot be shown to share
  // one, so "same cwd" stays a positive fact rather than a default.
  const evidence = evidenceOf({
    calls: [launchOf("lane-a", "worker", "", 1, 6), launchOf("lane-b", "reviewer", "", 2, 7)],
  });
  const declared: readonly Participant[] = [
    { key: "lane-a", role: "writer", agent: "worker", writes: [HANDLER] },
    { key: "lane-b", role: "writer", agent: "reviewer", writes: [HANDLER] },
  ];
  passed(await runCheck("writes.no_overlap@1", { participants: declared }, evidence), "an unset cwd cannot be compared");
});

test("a repeated declared path is one overlap, not two", async () => {
  // Pins `sharedPaths`: the intersection is a set, so a declaration that pads its write
  // list is a declaration defect (named once) and not a double conflict.
  const evidence = evidenceOf({
    calls: [launchOf("lane-a", "worker", CWD, 1, 6), launchOf("lane-b", "reviewer", CWD, 2, 7)],
  });
  const declared: readonly Participant[] = [
    { key: "lane-a", role: "writer", agent: "worker", writes: [HANDLER, HANDLER] },
    { key: "lane-b", role: "writer", agent: "reviewer", writes: [HANDLER] },
  ];
  const message = failure(await runCheck("writes.no_overlap@1", { participants: declared }, evidence));
  assert.equal(message.split(HANDLER).length - 1, 1, `the shared path must be named once, saw: ${message}`);
  const declarationsMessage = failure(await runCheck("launch.declarations@1", { participants: declared }, evidence));
  assert.match(declarationsMessage, /repeat/, "the padded write list is the declaration check's finding");
});

test("a repeated declaration and a second launch of one key are both named", async () => {
  const repeated: readonly Participant[] = [...DECLARATION, DECLARATION[0] as Participant];
  const repeatedMessage = failure(await runCheck("launch.declarations@1", { participants: repeated }, overlapping()));
  assert.match(repeatedMessage, /lane-a/);
  assert.match(repeatedMessage, /more than once/);

  const twice = evidenceOf({
    calls: [
      launchOf("lane-a", "worker", CWD, 1, 6),
      call({ key: "lane-a", occurrence: 2, params: { agent: "worker", cwd: CWD, task: "again" }, openedAt: 7, settledAt: 8 }),
    ],
  });
  const single: readonly Participant[] = [{ key: "lane-a", role: "writer", agent: "worker", writes: [HANDLER] }];
  const twiceMessage = failure(await runCheck("launch.declarations@1", { participants: single }, twice));
  assert.match(twiceMessage, /lane-a@1/);
  assert.match(twiceMessage, /lane-a@2/);
  passed(await runCheck("writes.no_overlap@1", { participants: single }, twice), "one declaration cannot conflict with itself");
});
