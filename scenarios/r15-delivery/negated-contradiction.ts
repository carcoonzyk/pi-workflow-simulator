/**
 * R15 #31 否定提及：报告里**提到** `CONTRADICTION: yes`（否定句 + fenced 示例）不得拉起 oracle。
 *
 * 复现的是真实事故（pi-onedev W2 r1）：旧载体用 indexOf 全文嗅探，把
 * 「**不**声明 CONTRADICTION: yes」这种否定句读成声明，凭空给一个不存在的矛盾制造权威。
 * 本报告的**唯一**判据是行首 `VERDICT: FAIL`：它没有 CONTRADICTION 声明行。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { assertNoLaunch, fixKey, fixOk, leg, pass, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

const REPORT = [
  "VERDICT: FAIL",
  "BLOCKERS: 1",
  "B1 [raw-history-attribution] 子代理独立会话被计进主历史",
  "说明：本轮**不**声明 CONTRADICTION: yes，因为本票与地图目标一致。",
  "",
  "历史报告里的示例（仅引用，不是本轮判词）：",
  "```",
  "CONTRADICTION: yes",
  "VERDICT: PASS",
  "```",
].join("\n");

export default defineScenario(
  leg({
    name: "negated-contradiction",
    results: [workerOk(0), review(0, REPORT), fixOk(1), review(1, pass())],
    checks: {
      "mention-without-declaration-never-launches-oracle": (context: CheckContext) => {
        assertNoLaunch("oracle-", context, "a negated mention or a fenced example must not trigger the oracle route");
      },
      "an-unparsed-contradiction-stays-empty-not-yes": (context: CheckContext) => {
        const report = context.result.value as Record<string, unknown>;
        const lane = (report["results"] as Record<string, unknown>[])[0];
        if (lane["oracleUsed"] !== false) assert.fail("a report without a declaration must not be read as CONTRADICTION: yes");
        const history = lane["history"] as Record<string, unknown>[];
        const firstReview = history.find((entry) => entry["stage"] === "review" && entry["round"] === 0);
        if (!firstReview) assert.fail("round-0 review must appear in history");
        if (firstReview["verdict"] !== "FAIL") assert.fail("the real declaration is VERDICT: FAIL, saw " + JSON.stringify(firstReview["verdict"]));
        if (firstReview["contradiction"] !== "") assert.fail("no declaration means empty, saw " + JSON.stringify(firstReview["contradiction"]));
      },
      "the-real-fail-declaration-still-drives-a-repair": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0), fixKey(1), reviewKey(1)]);
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS after the repair");
      },
    },
  }),
);
