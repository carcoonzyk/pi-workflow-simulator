/**
 * R14 #31 否定提及：报告里**提到** CONTRADICTION 字样（含否定句与 fenced 示例）不得拉起 oracle。
 *
 * 复现的是真实事故：旧载体用 indexOf 全文嗅探，把「无 MAP-CONTRADICTION：…」读成声明。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertNoLaunch, assertSequence, pass, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

const FIX_KEY = "fix-A0-pgclean-w2a-a552-v1-R1";
const REPORT = [
  "VERDICT: FAIL",
  "CONTRADICTION: no",
  "BLOCKERS: 1",
  "B1 [permission-gap] 变更面只靠路由 family 分类，缺逐次后端校验",
  "说明：本票与地图**无矛盾**，不存在 CONTRADICTION: yes 这种声明。",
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
    results: [
      workerOk(0),
      review(0, REPORT),
      { when: { key: FIX_KEY }, return: { ok: true, output: "已补逐次校验。", runId: "run-worker-1", outputReference: "fix-round-1.md" } },
      review(1, pass()),
    ],
    checks: {
      "mention-without-declaration-never-launches-oracle": (context: CheckContext) => {
        assertNoLaunch("oracle-", context, "prose mention (even negated) must not trigger the oracle route");
      },
      "the-fenced-example-is-not-a-declaration": (context: CheckContext) => {
        const report = context.result.value as Record<string, unknown> | undefined;
        const lane = ((report?.["results"] as Record<string, unknown>[]) ?? [])[0];
        if (lane["oracleUsed"] !== false) assert.fail("the fenced CONTRADICTION: yes is an example, not a declaration");
      },
      "the-real-fail-declaration-still-drives-a-repair": (context: CheckContext) => {
        assertSequence([workKey(0), reviewKey(0), FIX_KEY, reviewKey(1)], context);
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS after the repair");
      },
    },
  }),
);
