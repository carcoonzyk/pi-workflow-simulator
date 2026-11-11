/**
 * R15 #31 正控 + L7：只有行首 `CONTRADICTION: yes` 才拉 oracle；
 * 裁决必须**逐字**进入下一轮写者 payload（不是宿主转述、不是摘要）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { contradiction, fixKey, fixOk, leg, oracle, oracleKey, pass, review, reviewKey, statusOf, taskOfCall, workerOk, workKey } from "./definition.ts";

const RULING = "按 #164 口径只做确定性提取，不引入语义提炼，地图不再重开";

export default defineScenario(
  leg({
    name: "oracle-ruling-carried",
    results: [
      workerOk(0),
      review(0, contradiction(["B1 [map-scope-conflict] 票面要求提取器顺手做语义去重，与 #164 的算法自治冲突"])),
      oracle(0, "RULING: " + RULING),
      fixOk(1),
      review(1, pass()),
    ],
    checks: {
      "declared-contradiction-pulls-exactly-one-oracle": (context: CheckContext) => {
        const launched = context.calls.filter((call) => call.key.startsWith("oracle-")).map((call) => call.key);
        if (launched.length !== 1) assert.fail("exactly one oracle launch expected, saw " + JSON.stringify(launched));
        if (launched[0] !== oracleKey(0)) assert.fail("oracle must run at round 0, saw " + launched[0]);
      },
      "the-ruling-reaches-the-next-writer-verbatim": (context: CheckContext) => {
        const task = taskOfCall(context, fixKey(1));
        if (!task.includes(RULING)) assert.fail("the oracle ruling must be pasted verbatim into the repair payload");
      },
      "launch-order-is-work-review-oracle-fix-review": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0), oracleKey(0), fixKey(1), reviewKey(1)]);
      },
      "lane-ends-pass-and-records-oracle-usage": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS, saw " + statusOf(context));
        const report = context.result.value as Record<string, unknown>;
        const lane = (report["results"] as Record<string, unknown>[])[0];
        if (lane["oracleUsed"] !== true) assert.fail("lane must record oracleUsed=true");
        if (lane["oracleRuling"] !== RULING) assert.fail("the lane must carry the parsed ruling text, saw " + JSON.stringify(lane["oracleRuling"]));
      },
    },
  }),
);
