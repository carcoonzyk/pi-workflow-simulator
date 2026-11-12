/**
 * R9 circuit breaker: the same blocker set twice in a row stops the lane (N>=2).
 *
 * Renumbering must not defeat it - the signature is the blocker *content*, not the id.
 * The other lane still runs (its worktree is independent), but a blocked lane means the
 * merge never happens.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  R9_ARGS,
  assertNoLaunch,
  childKey,
  laneOf,
  laneVerdict,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";

const BLOCKER = "backend/src/server.rs:88 — status 面没有降级原因（加字段并断言可读）";
const SAME = laneVerdict({ verdict: "FAIL", blockers: [BLOCKER] });

export default defineScenario(
  r9Scenario({
    name: "stall",
    args: { ...R9_ARGS, maxRounds: 3 },
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey("163.reviewer.r1", SAME),
      childKey("163.worker.r2", workerOutput(2)),
      childKey("163.reviewer.r2", SAME),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "identical-blocker-set-breaks-before-round-three": (context) => {
        assertNoLaunch("163.worker.r3", context, "a repeated blocker set must stop the lane, not burn round 3");
        const lane = laneOf(context.result, "163");
        if (lane.status !== "STALLED") assert.fail("lane 163 must be STALLED, saw " + lane.status);
        if (lane.rounds !== 2) assert.fail("STALLED must stop at round 2, saw rounds=" + lane.rounds);
      },
      "the-independent-lane-still-runs": (context) => {
        const lane = laneOf(context.result, "160");
        if (lane.status !== "REVIEWED_PASS") assert.fail("lane 160 is independent and must still pass, saw " + lane.status);
      },
      "no-merge-while-a-lane-is-blocked": (context) => {
        assertNoLaunch("integrate", context, "a blocked lane must not be merged");
        assertNoLaunch("audit", context, "no merge means no combined audit");
        if (statusOf(context.result) !== "BLOCKED") assert.fail("run status must be BLOCKED, saw " + statusOf(context.result));
      },
      "integration-was-not-even-attempted": (context) => {
        const report = context.result.value as { readonly integration?: { readonly attempted?: unknown } } | undefined;
        if (report?.integration?.attempted !== false) assert.fail("report.integration.attempted must be false when no merge ran");
      },
    },
  }),
);
