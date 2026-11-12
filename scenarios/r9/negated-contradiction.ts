/**
 * R9 regression for the W2 incident: **presence is not an assertion**.
 *
 * The round-1 reviewer writes a *negative* declaration ("无 MAP_CONTRADICTION: YES") in its
 * prose and a machine block saying NONE. The old carrier matched the marker anywhere in the
 * text and convened an oracle for a contradiction that never existed; this leg pins that the
 * only thing read is the trailing fenced block.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  assertNoLaunch,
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
    name: "negated-contradiction",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey(
        "163.reviewer.r1",
        laneVerdict({
          verdict: "FAIL",
          blockers: ["backend/tests/carrier_guard_test.rs:41 — 缺 stored!=runtime 的定向断言（补一条）"],
          contradiction: "NONE",
          preamble: [
            "## 复核",
            "- 无 MAP_CONTRADICTION: YES：本票与地图、与 #162 的决议一致。",
            "- 也不需要 oracle：`=== LANE VERDICT ===` 块外的一切都只是散文。",
          ],
        }),
      ),
      childKey("163.worker.r2", workerOutput(2)),
      childKey("163.reviewer.r2", laneVerdict({ verdict: "PASS" })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "a-negated-mention-never-convenes-an-oracle": (context) => {
        assertNoLaunch("oracle", context, "the prose says 'no MAP_CONTRADICTION: YES'; that must not trip the router");
        if (laneOf(context.result, "163").oracleUsed) assert.fail("report.lanes[163].oracleUsed must be false");
      },
      "the-loop-continues-one-more-round": (context) => {
        const lane = laneOf(context.result, "163");
        if (lane.rounds !== 2) assert.fail("lane 163 must repair on round 2, saw rounds=" + lane.rounds);
        if (lane.status !== "REVIEWED_PASS") assert.fail("lane 163 must be REVIEWED_PASS, saw " + lane.status);
        if (statusOf(context.result) !== "DELIVERED") assert.fail("run status must be DELIVERED, saw " + statusOf(context.result));
      },
    },
  }),
);
