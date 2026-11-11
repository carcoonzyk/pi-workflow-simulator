/**
 * R14 #34 熔断：同一机制（同 id 同 slug）连续两轮 ⇒ STALLED，不再烧第三轮。
 * 同时钉住判定顺序里 STALLED 先于 CAPPED（reviewRounds=2 且 round=1 时两者同真）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, fail, reportPath, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

const FIX_KEY = "fix-A0-pgclean-w2a-a552-v1-R1";
const B = "B1 [ledger-cascade] 观测清理误删结算挂点";

export default defineScenario(
  leg({
    name: "stall-identity",
    results: [
      workerOk(0),
      review(0, fail([B])),
      { when: { key: FIX_KEY }, return: { ok: true, output: "修复中。", runId: "run-worker-1", outputReference: reportPath("fix", 1) } },
      review(1, fail([B])),
    ],
    checks: {
      "same-mechanism-twice-is-stalled-not-capped": (context: CheckContext) => {
        const status = statusOf(context);
        if (status !== "STALLED") {
          assert.fail("a repeated mechanism slug must STALL (order: PASS → STALLED → CAPPED), saw " + status);
        }
      },
      "stall-does-not-burn-another-round": (context: CheckContext) => {
        assertSequence([workKey(0), reviewKey(0), FIX_KEY, reviewKey(1)], context);
      },
      "stall-is-rejected-with-a-named-reason": (context: CheckContext) => {
        const report = context.result.value as Record<string, unknown> | undefined;
        if (!report) assert.fail("run must return a report");
        const laneResult = (report["results"] as Record<string, unknown>[])[0];
        if (laneResult["rejection"] !== "stalled") {
          assert.fail("stall must carry rejection='stalled', saw " + JSON.stringify(laneResult["rejection"]));
        }
        if (laneResult["ok"] !== false) assert.fail("a stalled lane must never report ok");
      },
    },
  }),
);
