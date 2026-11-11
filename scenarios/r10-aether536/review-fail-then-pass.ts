/**
 * R10 有界修复轮：reviewer 首轮 FAIL -> 修复 worker 拿到**原文** -> 第二轮 PASS。
 *
 * 钉住：修复轮不是重发一份泛泛的"再改改"，而是把上一轮 reviewer 报告整段交给修复者
 * （载体用 clip(...,12000) 原样嵌入）；且一旦第二轮 PASS，轮次停在 1，不再多烧一轮。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  REVIEW_KEY,
  WORKER_KEY,
  assertSequence,
  childOk,
  laneResult,
  r10Scenario,
  report,
  reviewerOutput,
  taskOfCall,
  workerOutput,
} from "./definition.ts";

const BLOCKER = "records 路径仍在发 DELETE FROM usage，结算快照被级联删除";
const FIX_KEY = WORKER_KEY.replace("work-", "fix-") + "-1";

export default defineScenario(
  r10Scenario({
    name: "review-fail-then-pass",
    results: [
      childOk(WORKER_KEY, workerOutput(1)),
      childOk(REVIEW_KEY, reviewerOutput("FAIL", [BLOCKER])),
      childOk(FIX_KEY, workerOutput(2)),
      childOk(REVIEW_KEY + "-R1", reviewerOutput("PASS")),
    ],
    checks: {
      "repair-round-runs-exactly-once": (context) => {
        assertSequence([WORKER_KEY + "@1", REVIEW_KEY + "@1", FIX_KEY + "@1", REVIEW_KEY + "-R1@1"], context);
      },
      "fix-worker-receives-the-reviewer-text-verbatim": (context) => {
        const task = taskOfCall(context, FIX_KEY);
        if (!task.includes(BLOCKER)) {
          assert.fail("the repair task must carry the previous reviewer blocker verbatim: " + JSON.stringify(BLOCKER));
        }
        if (!task.includes("逐条")) assert.fail("the repair task must demand every prescription, not a subset");
      },
      "lane-ends-pass-with-one-spent-round": (context) => {
        const lane = laneResult(context, 0);
        if (lane["verdict"] !== "PASS") assert.fail("lane must end PASS, saw " + JSON.stringify(lane["verdict"]));
        if (lane["rounds"] !== 1) assert.fail("exactly one repair round must be spent, saw " + JSON.stringify(lane["rounds"]));
        if (report(context)["ok"] !== true) assert.fail("run must be ok after the second review");
      },
    },
  }),
);
