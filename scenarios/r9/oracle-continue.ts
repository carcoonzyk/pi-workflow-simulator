/**
 * R9 escalation, positive ruling: the ruling text becomes round 2's binding input.
 *
 * The oracle is only useful if its decision is carried into the writer's payload; a ruling
 * that stays in the orchestrator's variable and never reaches the writer is decoration.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  assertCarried,
  childKey,
  integrationBlock,
  laneOf,
  laneVerdict,
  oracleRuling,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";
import { callOf } from "../shared/evidence.ts";

const RULING_BODY = "裁决：采用 UPSERT { _key: event_id }，并把「已存在=正常」写进调用方契约。";

export default defineScenario(
  r9Scenario({
    name: "oracle-continue",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey(
        "163.reviewer.r1",
        laneVerdict({
          verdict: "FAIL",
          blockers: ["backend/src/storage/subject.rs:337 — 重复登记语义二选一未裁定（需地图裁决）"],
          contradiction: "YES",
        }),
      ),
      childKey("oracle.163.r1", oracleRuling("YES", RULING_BODY)),
      childKey("163.worker.r2", workerOutput(2)),
      childKey("163.reviewer.r2", laneVerdict({ verdict: "PASS" })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "ruling-reaches-the-next-writer": (context) => {
        assertCarried(context, "163.worker.r2", "UPSERT");
        const task = callOf(context.calls, "163.worker.r2").params["task"];
        if (typeof task !== "string" || !task.includes("oracle 对地图矛盾的裁决")) {
          assert.fail("the round-2 worker task must label the oracle ruling as binding");
        }
        if (typeof task !== "string" || !task.includes(RULING_BODY)) {
          assert.fail("the ruling body itself must reach the writer");
        }
      },
      "continue-yes-unlocks-exactly-one-more-round": (context) => {
        const lane = laneOf(context.result, "163");
        if (lane.rounds !== 2) assert.fail("the lane repairs on round 2, saw rounds=" + lane.rounds);
        if (lane.oracleUsed !== true) assert.fail("report.lanes[163].oracleUsed must be true");
        if (statusOf(context.result) !== "DELIVERED") assert.fail("run status must be DELIVERED, saw " + statusOf(context.result));
      },
    },
  }),
);
