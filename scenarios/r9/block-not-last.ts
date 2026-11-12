/**
 * R9 contract: the machine block is the **last** content, nothing may follow it.
 *
 * A reviewer that narrates after its verdict ("补充说明：以上为第 1 轮结论") has not left an
 * unambiguous verdict, so the loop treats it as INVALID rather than guessing which block wins.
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
    name: "block-not-last",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey(
        "163.reviewer.r1",
        laneVerdict({
          verdict: "FAIL",
          blockers: ["docs/subject-carrier.md:46 — 措辞仍写「借一枚真的」（改成「某个 client 的载体」）"],
          epilogue: [
            "",
            "补充说明：以上为第 1 轮结论，下一轮只看新增 diff。",
            "Output saved to: /absolute/project/.pi/agent/sessions/x/subagent-artifacts/y/context.md (2.0 KB, 40 lines). Read this file if needed.",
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
      "trailing-prose-invalidates-the-block": (context) => {
        const lane = laneOf(context.result, "163");
        if (lane.history[0]?.verdict !== "INVALID") {
          assert.fail("a verdict followed by prose must be INVALID, saw " + String(lane.history[0]?.verdict));
        }
        if (lane.rounds !== 2) assert.fail("the lane must be sent back for round 2, saw rounds=" + lane.rounds);
        if (statusOf(context.result) !== "DELIVERED") assert.fail("run status must be DELIVERED, saw " + statusOf(context.result));
      },
    },
  }),
);
