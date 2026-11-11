/**
 * R15 回归（LivingMemory#170 r0 真机误判）：`P2-1 [slug]` 这类**编号子项**不是缺陷项。
 *
 * 真机现场：评审给 `VERDICT: PASS` + 4 条 `- **P2-N [机制名]**` 非阻断 Notes，
 * 载体旧判据把 `P2-1` 读成 id=`P2` 的缺陷（横线被当成 id 后的分隔符）⇒ 判 REVIEW_INCOHERENT，
 * 把一个 PASS 打成不可交付。本腿钉住：P2 子项不产生缺陷身份，PASS 仍是 PASS。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, pass, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

const REPORT = [
  "VERDICT: PASS",
  "CONTRADICTION: no",
  "",
  "## 7. Notes（P2，非阻断，共 2）",
  "",
  "- **P2-1 [mutation-restore-receipt-missing]** [申报口径勘误]：restored=YES 只写 stdout，没有证据文件接收它。",
  "- **P2-2 [census-conservation-partial-append]** [本票内可修]：守恒式在 appended < pending 时不成立。",
  "",
  "## 8. 残余风险",
  "",
  "1. 真实语料全量 apply 未重跑。",
].join("\n");

export default defineScenario(
  leg({
    name: "p2-item-is-not-a-finding",
    results: [workerOk(0), review(0, REPORT)],
    checks: {
      "numbered-p2-items-do-not-become-findings": (context: CheckContext) => {
        const status = statusOf(context);
        if (status !== "PASS") assert.fail("a PASS with P2 notes must stay PASS, saw " + status);
      },
      "the-lane-does-not-flag-a-legacy-identity": (context: CheckContext) => {
        const report = context.result.value as Record<string, unknown>;
        const lane = (report["results"] as Record<string, unknown>[])[0];
        if (lane["legacyIdentity"] !== false) assert.fail("P2-N is not a finding id; legacyIdentity must stay false");
        if (report["ok"] !== true) assert.fail("the run must report ok=true");
      },
      "exactly-work-then-review": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0)]);
      },
    },
  }),
);
