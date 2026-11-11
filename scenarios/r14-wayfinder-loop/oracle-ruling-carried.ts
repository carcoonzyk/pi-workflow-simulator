/**
 * R14 #31 正控 + L7：只有行首 `CONTRADICTION: yes` 才拉 oracle；
 * 裁决必须**逐字**进入下一轮写者 payload（不是宿主转述、不是摘要）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, contradiction, oracle, oracleKey, pass, review, reviewKey, statusOf, taskOfCall, workerOk, workKey } from "./definition.ts";

const FIX_KEY = "fix-A0-pgclean-w2a-a552-v1-R1";
const RULING = "RULING: 按 #534 的权限分层执行（只读 admin:system:read / 变更 admin:system:admin），地图不再重开";

export default defineScenario(
  leg({
    name: "oracle-ruling-carried",
    results: [
      workerOk(0),
      review(0, contradiction(["B1 [map-scope-conflict] 票面要求内置工具直连旧 worker，与 #534 的单一 service 契约冲突"])),
      oracle(0, RULING),
      { when: { key: FIX_KEY }, return: { ok: true, output: "已按裁决改造。", runId: "run-worker-1", outputReference: "fix-round-1.md" } },
      review(1, pass()),
    ],
    checks: {
      "declared-contradiction-pulls-exactly-one-oracle": (context: CheckContext) => {
        const launched = context.calls.filter((c) => c.key.startsWith("oracle-")).map((c) => c.key);
        if (launched.length !== 1) assert.fail("exactly one oracle launch expected, saw " + JSON.stringify(launched));
        if (launched[0] !== oracleKey(0)) assert.fail("oracle must run at round 0, saw " + launched[0]);
      },
      "the-ruling-reaches-the-next-writer-verbatim": (context: CheckContext) => {
        const task = taskOfCall(context, FIX_KEY);
        if (!task.includes(RULING)) {
          assert.fail("the oracle ruling must be pasted verbatim into the repair payload");
        }
      },
      "launch-order-is-work-review-oracle-fix-review": (context: CheckContext) => {
        assertSequence([workKey(0), reviewKey(0), oracleKey(0), FIX_KEY, reviewKey(1)], context);
      },
      "lane-ends-pass-and-records-oracle-usage": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS, saw " + statusOf(context));
        const report = context.result.value as Record<string, unknown> | undefined;
        const lane = ((report?.["results"] as Record<string, unknown>[]) ?? [])[0];
        if (lane["oracleUsed"] !== true) assert.fail("lane must record oracleUsed=true");
        if (!String(lane["oracleRuling"] ?? "").includes(RULING)) assert.fail("the lane must carry the ruling text");
      },
    },
  }),
);
