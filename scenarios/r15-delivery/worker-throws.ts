/**
 * R15 #32 保真形状 A：子代理失败以 **throw** 到达 ⇒ 归一名态，零 reviewer 派发。
 * （真机 kernel 对 !ok 抛错；写反的 `if (!ok)` 分支在这里就是死代码。）
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { assertNoLaunch, leg, statusOf, workerThrows, workKey } from "./definition.ts";

export default defineScenario(
  leg({
    name: "worker-throws",
    results: [workerThrows(0, "gate failed: 3 tests red")],
    checks: {
      "a-throwing-worker-is-a-named-failure": (context: CheckContext) => {
        if (statusOf(context) !== "WORKER_FAILED") assert.fail("a thrown child must surface as WORKER_FAILED, saw " + statusOf(context));
      },
      "no-review-no-oracle-after-a-dead-worker": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0)]);
        assertNoLaunch("review-", context, "a dead worker must not burn a reviewer round");
        assertNoLaunch("oracle-", context, "a dead worker must not pull an oracle");
      },
      "the-run-returns-a-report-instead-of-throwing-out": (context: CheckContext) => {
        const report = context.result.value as Record<string, unknown> | undefined;
        if (!report) assert.fail("the workflow must return a structured report, not reject");
        if (report["ok"] !== false) assert.fail("a failed lane must make the run ok=false");
      },
    },
  }),
);
