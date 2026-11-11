/**
 * R14 L7 边界：oracle 判 `RULING: STOP` ⇒ 停在该轮，零后续写者；未解析 ⇒ ORACLE_UNPARSED。
 * 这一腿钉 STOP（另一腿在 src 的 NC 里由守卫覆盖）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, contradiction, oracle, oracleKey, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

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
        assertSequence([workKey(0), reviewKey(0), oracleKey(0)], context);
      },
      "stop-is-a-named-status-not-a-bare-failure": (context: CheckContext) => {
        if (statusOf(context) !== "ORACLE_STOPPED") {
          assert.fail("an oracle STOP must surface as ORACLE_STOPPED, saw " + statusOf(context));
        }
      },
    },
  }),
);
