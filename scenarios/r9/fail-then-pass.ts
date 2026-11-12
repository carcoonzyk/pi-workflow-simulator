/**
 * R9 repair loop: the reviewer fails round 1 with a named blocker, round 2 is green.
 *
 * The point is *carry*: round 2's worker must receive the round-1 reviewer text verbatim.
 * A loop that re-briefs from the ticket alone is the "single-step mouthpiece" failure the
 * script exists to remove.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  assertCarried,
  assertNoLaunch,
  assertSequence,
  childKey,
  integrationBlock,
  laneOf,
  laneVerdict,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";

const BLOCKER = "backend/src/main.rs:120 — 缺 fail-closed 反向用例（补 config!=stored 的定向断言）";
const ROUND1 = laneVerdict({
  verdict: "FAIL",
  blockers: [BLOCKER],
  preamble: ["## 复核", "启动期接线已落地，但反向用例只覆盖了 stored!=runtime。"],
});

export default defineScenario(
  r9Scenario({
    name: "fail-then-pass",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey("163.reviewer.r1", ROUND1),
      childKey("163.worker.r2", workerOutput(2)),
      childKey("163.reviewer.r2", laneVerdict({ verdict: "PASS" })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "one-repair-round-then-merge": (context) => {
        assertSequence(
          [
            "preflight@1",
            "163.worker.r1@1",
            "163.reviewer.r1@1",
            "163.worker.r2@1",
            "163.reviewer.r2@1",
            "160.worker.r1@1",
            "160.reviewer.r1@1",
            "integrate@1",
            "audit@1",
          ],
          context,
        );
      },
      "round-2-worker-receives-the-reviewer-text-verbatim": (context) => {
        assertCarried(context, "163.worker.r2", BLOCKER);
        assertCarried(context, "163.worker.r2", "只覆盖了 stored!=runtime");
      },
      "lane-history-remembers-the-fail": (context) => {
        const lane = laneOf(context.result, "163");
        if (lane.history.length !== 2) assert.fail("lane 163 must carry 2 rounds of history, saw " + lane.history.length);
        if (lane.history[0]?.verdict !== "FAIL") assert.fail("round 1 must be recorded as FAIL");
        if (lane.history[1]?.verdict !== "PASS") assert.fail("round 2 must be recorded as PASS");
        if (lane.blockers !== 0) assert.fail("a PASS must clear the blocker count");
        if (statusOf(context.result) !== "DELIVERED") assert.fail("run status must be DELIVERED, saw " + statusOf(context.result));
      },
      "a-failed-round-does-not-convene-an-oracle": (context) => {
        assertNoLaunch("oracle", context, "FAIL without MAP_CONTRADICTION must not convene an oracle");
      },
    },
  }),
);
