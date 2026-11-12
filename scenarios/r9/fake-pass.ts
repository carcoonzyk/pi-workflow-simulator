/**
 * R9 contract: "PASS with blockers" is not a pass, it is an illegal machine block.
 *
 * A reviewer that lists defects and still prints VERDICT: PASS is exactly the R2 shape
 * (a delivery that was not delivered). The loop must treat the block as INVALID and send
 * the lane back for another round, not merge it.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  childKey,
  integrationBlock,
  laneOf,
  laneVerdict,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";

export default defineScenario(
  r9Scenario({
    name: "fake-pass",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey(
        "163.reviewer.r1",
        laneVerdict({ verdict: "PASS", blockers: ["backend/src/main.rs:64 — override 之后没有回到 fail-closed（拆回默认路径）"] }),
      ),
      childKey("163.worker.r2", workerOutput(2)),
      childKey("163.reviewer.r2", laneVerdict({ verdict: "PASS" })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "incoherent-block-is-not-a-verdict": (context) => {
        const lane = laneOf(context.result, "163");
        const first = lane.history[0];
        if (first === undefined) assert.fail("lane 163 must record round 1");
        if (first.verdict !== "INVALID") assert.fail("PASS+blockers must be recorded as INVALID, saw " + first.verdict);
        if (lane.rounds !== 2) assert.fail("the lane must be sent back for round 2, saw rounds=" + lane.rounds);
        if (statusOf(context.result) !== "DELIVERED") assert.fail("the real round-2 PASS must still deliver, saw " + statusOf(context.result));
      },
    },
  }),
);
