/**
 * R14 #32 保真形状 B：同一个失败以 **{ ok: false }** 到达（不收束成 throw 的宿主）
 * ⇒ 必须归一到与 throw 完全相同的名态。两种形状不许有两种结论。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertNoLaunch, assertSequence, statusOf, workerFails, workKey } from "./definition.ts";

export default defineScenario(
  leg({
    name: "worker-false-shape",
    results: [workerFails(0, "gate failed: 3 tests red")],
    checks: {
      "an-ok-false-child-is-the-same-failure-as-a-throw": (context: CheckContext) => {
        if (statusOf(context) !== "WORKER_FAILED") {
          assert.fail("{ok:false} must normalise to WORKER_FAILED exactly like a throw, saw " + statusOf(context));
        }
      },
      "no-downstream-launch-on-a-dead-worker": (context: CheckContext) => {
        assertSequence([workKey(0)], context);
        assertNoLaunch("review-", context, "reviewer must not run when the worker never succeeded");
      },
    },
  }),
);
