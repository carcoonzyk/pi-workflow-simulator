/**
 * R9 resume leg: a lane that is already green is carried over, and the one that is not
 * starts at round 4 with the previous reviewer text handed over **as a file path**.
 *
 * This is not a convenience: the first real run (LivingMemory run 5fc47f30) spent all three
 * rounds on both lanes, and lane 160 was still FAIL at round 3 with one escapable guard.
 * Re-running lane 163 from round 1 would re-construct an already-passing lane; the honest
 * move is to carry its final review and resume only the lane that is still red.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  R9_ARGS,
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
import { callOf, taskOf } from "../shared/evidence.ts";

const CARRIED_163 = "/mnt/tmp/lanes/lm-p5-w5/reports/lane-163-review-r3.md";
const CARRIED_160 = "/mnt/tmp/lanes/lm-p5-w5/reports/lane-160-review-r3.md";

export default defineScenario(
  r9Scenario({
    name: "resume-rounds",
    args: {
      ...R9_ARGS,
      maxRounds: 1,
      lanes: [
        { ...R9_ARGS.lanes[0], reviewed: { reviewPath: CARRIED_163 } },
        { ...R9_ARGS.lanes[1], startRound: 4, carryReviewPath: CARRIED_160 },
      ],
    },
    results: [
      childKey("preflight", preflight("READY")),
      childKey("160.worker.r4", workerOutput(4)),
      childKey("160.reviewer.r4", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "the-reviewed-lane-is-not-reconstructed": (context) => {
        assertNoLaunch("163", context, "a lane whose final review is on disk must not be re-run");
        const lane = laneOf(context.result, "163");
        if (lane.status !== "REVIEWED_PASS") assert.fail("lane 163 must be carried as REVIEWED_PASS, saw " + lane.status);
        if (lane.rounds !== 0) assert.fail("lane 163 must not consume a round, saw rounds=" + lane.rounds);
      },
      "the-resumed-lane-starts-at-round-4-with-the-carried-review": (context) => {
        assertSequence(["preflight@1", "160.worker.r4@1", "160.reviewer.r4@1", "integrate@1", "audit@1"], context);
        const worker = taskOf(callOf(context.calls, "160.worker.r4"));
        if (!worker.includes(CARRIED_160)) assert.fail("the resumed worker must be handed the carried review path verbatim");
        if (!worker.includes("第 4/4 轮")) assert.fail("the resumed worker must know which round it is (4/4)");
        const reviewer = taskOf(callOf(context.calls, "160.reviewer.r4"));
        if (!reviewer.includes(CARRIED_160)) assert.fail("the resumed reviewer must be handed the same carried review path");
        if (statusOf(context.result) !== "DELIVERED") assert.fail("run status must be DELIVERED, saw " + statusOf(context.result));
      },
      "the-merge-uses-the-carried-review-as-evidence": (context) => {
        const task = taskOf(callOf(context.calls, "integrate"));
        if (!task.includes(CARRIED_163)) assert.fail("the merge must be told which review covers lane 163");
        if (!task.includes(CARRIED_160.replace("-r3.md", "-r4.md"))) assert.fail("the merge must be told which review covers lane 160");
      },
    },
  }),
);
