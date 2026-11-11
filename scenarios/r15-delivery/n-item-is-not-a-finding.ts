/**
 * R15 回归（LivingMemory#167 r1 真机误判）：`N1 [slug]` 这类**非阻断观察**不是缺陷项。
 *
 * 真机现场逐字复刻：评审首行 `VERDICT: PASS`，`blockers_count: 0` 写在 **fenced yaml** 里
 * （载体按契约跳过 fenced 块），随后用 `N1 [机制名]` 列了 6 条观察。
 * 旧判据把 `N1` 当缺陷 id ⇒ 判 REVIEW_INCOHERENT，把 PASS 打成不可交付。
 *
 * 钉住两条独立路径：
 *   1) fenced 里的计数读不到 ⇒ 缺陷身份必须由 `B` 前缀契约决定（N 与 P 前缀一律不是缺陷）；
 *   2) 行首 `BLOCKERS: 0` 显式声明时，观察项同样不得推翻 PASS。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, review, statusOf, workerOk } from "./definition.ts";

const OBSERVATIONS = [
  "## 六、非阻断观察（不构成判词）",
  "",
  "N1 [assembler-equivalence-self-referential] 流式切块与全量切块的等价性测试是自反比较。",
  "N2 [head-view-per-batch-quadratic] 每个新批次都全量读回运行账。",
  "N4 [growth-activation-overclaim] 生产内核恒 growth=None。",
];

const FENCED_COUNT = [
  "VERDICT: PASS",
  "CONTRADICTION: no",
  "",
  "```yaml",
  "blockers_count: 0",
  "warnings_count: 3",
  "```",
  "",
  ...OBSERVATIONS,
].join("\n");

export default defineScenario(
  leg({
    name: "n-item-is-not-a-finding",
    results: [workerOk(0), review(0, FENCED_COUNT)],
    checks: {
      "observation-items-do-not-become-findings": (context: CheckContext) => {
        const status = statusOf(context);
        if (status !== "PASS") assert.fail("a PASS whose count is fenced must still be PASS, saw " + status);
      },
      "the-lane-flags-no-legacy-identity": (context: CheckContext) => {
        const report = context.result.value as Record<string, unknown>;
        const lane = (report["results"] as Record<string, unknown>[])[0];
        if (lane["legacyIdentity"] !== false) assert.fail("N-N is an observation id, not a finding");
        if (report["ok"] !== true) assert.fail("the run must report ok=true");
      },
    },
  }),
);
