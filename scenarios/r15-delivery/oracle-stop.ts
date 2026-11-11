/**
 * R15 L7 边界：oracle 判 `RULING: STOP` ⇒ 停在该轮，零后续写者；未解析 ⇒ ORACLE_UNPARSED。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { contradiction, leg, oracle, oracleKey, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

export default defineScenario(
  leg({
    name: "oracle-stop",
    results: [
      workerOk(0),
      review(0, contradiction(["B1 [irreconcilable] 票面与地图目标互斥"])),
      oracle(0, "RULING: STOP"),
    ],
    checks: {
      "stop-ends-the-lane-without-a-writer": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0), oracleKey(0)]);
      },
      "stop-is-a-named-status-not-a-bare-failure": (context: CheckContext) => {
        if (statusOf(context) !== "ORACLE_STOPPED") assert.fail("an oracle STOP must surface as ORACLE_STOPPED, saw " + statusOf(context));
        const report = context.result.value as Record<string, unknown>;
        if (report["ok"] !== false) assert.fail("a stopped lane must make the run ok=false, not throw");
      },
    },
  }),
);
