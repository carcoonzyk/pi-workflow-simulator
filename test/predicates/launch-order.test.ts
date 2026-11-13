/**
 * `launch.sequence`, `launch.count` and `launch.before` (#39 Q7).
 *
 * The three teeth this file carries:
 * - a raw call the kernel served from reuse is not a launch, so it can neither
 *   add an order entry nor bump a count (a summary that padded counts with
 *   reuse would red the `reuse` leg below);
 * - a pending launch settles never, so it can never be "before" anything;
 * - a missing launch is a failed check with the selector echoed, never a throw.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { PredicateEvidence } from "../../src/predicates/types.ts";

/** The element of `PredicateEvidence.reuses`; the alias was exported only for tests. */
type ReusedRawCall = NonNullable<PredicateEvidence["reuses"]>[number];
import { call, evidenceOf, failure, passed, runCheck } from "./fixtures.ts";

test("launch.sequence compares the whole actual order, including an empty expectation", async () => {
  const evidence = evidenceOf({
    calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 }), call({ key: "lane-b", openedAt: 3, settledAt: 4 })],
  });
  passed(await runCheck("launch.sequence@1", { expected: [{ key: "lane-a" }, { key: "lane-b" }] }, evidence));
  const reordered = failure(
    await runCheck("launch.sequence@1", { expected: [{ key: "lane-b" }, { key: "lane-a" }] }, evidence),
  );
  assert.match(reordered, /first divergence at index 0/);
  assert.match(reordered, /lane-b@1/, "the message names what was expected there");
  assert.match(reordered, /lane-a@1/, "and what the run really had");

  passed(await runCheck("launch.sequence@1", { expected: [] }, evidenceOf({ calls: [] })));
  const nothingRan = failure(await runCheck("launch.sequence@1", { expected: [{ key: "lane-a" }] }, evidenceOf({ calls: [] })));
  assert.match(nothingRan, /first divergence at index 0/);
});

test("launch.sequence distinguishes a truncated run from a reordered one", async () => {
  const truncated = evidenceOf({ calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 })] });
  const message = failure(await runCheck("launch.sequence@1", { expected: [{ key: "lane-a" }, { key: "lane-b" }] }, truncated));
  assert.match(message, /first divergence at index 1/);
  assert.match(message, /the run had nothing/);
});

test("launch.count counts actual launches and ignores reuse", async () => {
  const reuses: readonly ReusedRawCall[] = [
    { callId: "raw-2", launchCallId: "call-lane-a-1", key: "lane-a", occurrence: 1 },
    { callId: "raw-3", launchCallId: "call-lane-a-1", key: "lane-a", occurrence: 1 },
  ];
  const evidence = evidenceOf({ calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 })], reuses });
  passed(await runCheck("launch.count@1", { key: "lane-a", expected: 1 }, evidence));
  const message = failure(await runCheck("launch.count@1", { key: "lane-a", expected: 2 }, evidence));
  assert.match(message, /saw 1 actual launch/, "two raw calls were served from reuse; they are not launches");
});

test("launch.count separates every occurrence from one occurrence", async () => {
  const evidence = evidenceOf({
    calls: [
      call({ key: "lane", occurrence: 1, openedAt: 1, settledAt: 2 }),
      call({ key: "lane", occurrence: 2, openedAt: 3, settledAt: 4 }),
    ],
  });
  passed(await runCheck("launch.count@1", { key: "lane", expected: 2 }, evidence));
  passed(await runCheck("launch.count@1", { key: "lane", occurrence: 2, expected: 1 }, evidence));
  const once = failure(await runCheck("launch.count@1", { key: "lane", occurrence: 1, expected: 2 }, evidence));
  assert.match(once, /occurrence 1/);
});

test("launch.count supports a key prefix and a zero expectation", async () => {
  const evidence = evidenceOf({
    calls: [
      call({ key: "lane-a", openedAt: 1, settledAt: 2 }),
      call({ key: "lane-b", openedAt: 3, settledAt: 4 }),
      call({ key: "integrate", openedAt: 5, settledAt: 6 }),
    ],
  });
  passed(await runCheck("launch.count@1", { keyPrefix: "lane-", expected: 2 }, evidence));
  const message = failure(await runCheck("launch.count@1", { keyPrefix: "lane-", expected: 3 }, evidence));
  assert.match(message, /prefix 'lane-'/);
  assert.match(message, /saw 2/);
  passed(await runCheck("launch.count@1", { key: "merge", expected: 0 }, evidence));
  const unexpected = failure(await runCheck("launch.count@1", { key: "merge", expected: 1 }, evidence));
  assert.match(unexpected, /saw 0/);
});

test("launch.before requires a real settlement, not just an earlier opening", async () => {
  const evidence = evidenceOf({
    calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 }), call({ key: "lane-b", openedAt: 3, settledAt: 4 })],
  });
  passed(await runCheck("launch.before@1", { earlier: { key: "lane-a" }, later: { key: "lane-b" } }, evidence));
  const reversed = failure(await runCheck("launch.before@1", { earlier: { key: "lane-b" }, later: { key: "lane-a" } }, evidence));
  assert.match(reversed, /settled at event 4/);
  assert.match(reversed, /opened at event 1/);
});

test("launch.before refuses touching intervals and a pending barrier", async () => {
  const touching = evidenceOf({
    calls: [call({ key: "lane-a", openedAt: 1, settledAt: 3 }), call({ key: "lane-b", openedAt: 3, settledAt: 4 })],
  });
  const message = failure(await runCheck("launch.before@1", { earlier: { key: "lane-a" }, later: { key: "lane-b" } }, touching));
  assert.match(message, /not before/);

  const pendingBarrier = evidenceOf({
    calls: [
      call({ key: "lane-a", openedAt: 1, settledAt: null, outcome: "pending" }),
      call({ key: "lane-b", openedAt: 3, settledAt: 4 }),
    ],
  });
  const pendingMessage = failure(
    await runCheck("launch.before@1", { earlier: { key: "lane-a" }, later: { key: "lane-b" } }, pendingBarrier),
  );
  assert.match(pendingMessage, /never settled/, "a pending launch cannot be the earlier side of a barrier");
});

test("a rejected earlier launch is a settled barrier, not a pending one", async () => {
  // Pins `settledBefore`'s definition of "settled": a real settlement, whichever
  // way it went. A pending launch (covered above) is the only non-settling state.
  const evidence = evidenceOf({
    calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2, outcome: "rejected" }), call({ key: "lane-b", openedAt: 3, settledAt: 4 })],
  });
  passed(await runCheck("launch.before@1", { earlier: { key: "lane-a" }, later: { key: "lane-b" } }, evidence), "a rejection still settles");
});

test("a missing side of the barrier is a failed check that names the selector", async () => {
  const evidence = evidenceOf({ calls: [call({ key: "lane-a", openedAt: 1, settledAt: 2 })] });
  const message = failure(await runCheck("launch.before@1", { earlier: { key: "lane-a" }, later: { key: "lane-z" } }, evidence));
  assert.match(message, /no actual launch matches lane-z@1/);
});
