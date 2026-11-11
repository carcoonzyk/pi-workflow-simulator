/**
 * R14 #34 反向：同一个位置编号换了机制名 ⇒ 是**另一件事**，不许判 STALLED。
 * 载体必须继续消耗修复轮，直到 PASS（这里是第 3 轮）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, fail, pass, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

const FIX1 = "fix-A0-pgclean-w2a-a552-v1-R1";
const FIX2 = "fix-A0-pgclean-w2a-a552-v1-R2";

export default defineScenario(
  leg({
    name: "slug-change-continues",
    results: [
      workerOk(0),
      review(0, fail(["B1 [ledger-cascade] 观测清理误删结算挂点"])),
      { when: { key: FIX1 }, return: { ok: true, output: "修复 A。", runId: "run-worker-1", outputReference: "fix-round-1.md" } },
      review(1, fail(["B1 [double-write] 预览执行双写同一任务"])),
      { when: { key: FIX2 }, return: { ok: true, output: "修复 B。", runId: "run-worker-2", outputReference: "fix-round-2.md" } },
      review(2, pass()),
    ],
    checks: {
      "a-different-mechanism-under-the-same-id-does-not-stall": (context: CheckContext) => {
        const status = statusOf(context);
        if (status === "STALLED") {
          assert.fail("B1 changed mechanism name; that is a different defect and must not be reported as no-progress");
        }
        if (status !== "PASS") assert.fail("lane must keep going to PASS, saw " + status);
      },
      "two-repairs-are-spent-before-pass": (context: CheckContext) => {
        assertSequence([workKey(0), reviewKey(0), FIX1, reviewKey(1), FIX2, reviewKey(2)], context);
      },
    },
  }),
);
