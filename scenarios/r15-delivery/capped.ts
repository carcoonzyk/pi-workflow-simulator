/**
 * R15 有界终止：每轮都是**不同机制**的 FAIL ⇒ 不判 STALLED，烧满 reviewRounds 后 CAPPED。
 * （反向说明 #34：换机制就该继续，但轮次上限仍然有效。）
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { fail, fixKey, fixOk, leg, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

export default defineScenario(
  leg({
    name: "capped",
    results: [
      workerOk(0),
      review(0, fail(["B1 [raw-history-attribution] 子代理独立会话被计进主历史"])),
      fixOk(1),
      review(1, fail(["B1 [content-hash-dedupe] 同一条原始记录被追加两次"])),
      fixOk(2),
      review(2, fail(["B1 [watermark-continuation] 增量续接把水位倒退"])),
    ],
    checks: {
      "distinct-mechanisms-never-stall-but-the-cap-still-binds": (context: CheckContext) => {
        if (statusOf(context) !== "CAPPED") assert.fail("three distinct mechanisms must end CAPPED, saw " + statusOf(context));
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0), fixKey(1), reviewKey(1), fixKey(2), reviewKey(2)]);
      },
      "the-cap-is-not-a-stall": (context: CheckContext) => {
        const report = context.result.value as Record<string, unknown>;
        const lane = (report["results"] as Record<string, unknown>[])[0];
        if (lane["rejection"] !== "capped") assert.fail("the cap must carry rejection='capped', saw " + JSON.stringify(lane["rejection"]));
        if (lane["rounds"] !== 2) assert.fail("two repair rounds expected, saw " + JSON.stringify(lane["rounds"]));
      },
    },
  }),
);
