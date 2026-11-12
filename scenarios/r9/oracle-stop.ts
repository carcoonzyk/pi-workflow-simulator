/**
 * R9 escalation, negative ruling: a real map contradiction convenes the oracle once, and
 * CONSTRAINS the lane to stop when the ruling says CONTINUE: NO.
 *
 * "CONSTRAINS" is the point: the loop must not treat the oracle as a rubber stamp that
 * unlocks another round.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  assertNoLaunch,
  childKey,
  laneOf,
  laneVerdict,
  oracleRuling,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";
import { callOf, taskOf } from "../shared/evidence.ts";

export default defineScenario(
  r9Scenario({
    name: "oracle-stop",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey(
        "163.reviewer.r1",
        laneVerdict({
          verdict: "FAIL",
          blockers: ["backend/src/storage/subject.rs:337 — 票面要求二选一，但两者对「已存在」语义不同（需裁定）"],
          contradiction: "YES",
          preamble: [
            "## 地图矛盾",
            "票面 §3 允许 UPSERT 或「先查后写」，但 #162 r2 的勘误把「折行」判为假声明：两种实现给出的",
            "「重复登记」语义相反，施工方无法自证该择哪一个。",
          ],
        }),
      ),
      childKey("oracle.163.r1", oracleRuling("NO")),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "the-oracle-is-convened-exactly-once": (context) => {
        const oracle = callOf(context.calls, "oracle.163.r1");
        const task = taskOf(oracle);
        if (!task.includes("语义相反")) assert.fail("the oracle must receive the reviewer's contradiction text");
        assertNoLaunch("oracle.163.r2", context, "one oracle per lane");
      },
      "continue-no-stops-the-lane": (context) => {
        assertNoLaunch("163.worker.r2", context, "CONTINUE: NO must stop the lane");
        const lane = laneOf(context.result, "163");
        if (lane.status !== "BLOCKED_CONTRADICTION") assert.fail("lane 163 must be BLOCKED_CONTRADICTION, saw " + lane.status);
        if (statusOf(context.result) !== "BLOCKED") assert.fail("run status must be BLOCKED, saw " + statusOf(context.result));
      },
      "no-merge-after-a-blocked-contradiction": (context) => {
        assertNoLaunch("integrate", context, "a blocked contradiction must not reach the merge");
      },
    },
  }),
);
