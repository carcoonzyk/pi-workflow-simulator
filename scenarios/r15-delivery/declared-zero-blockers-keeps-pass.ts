/**
 * R15 #167 r1 第二条：行首 `BLOCKERS: 0` 显式声明时，`N*`/`P*` 观察项同样不得推翻 PASS。
 * （与 n-item-is-not-a-finding 分开：结果表不允许同 key 两条，故独立成腿。）
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, review, statusOf, workerOk } from "./definition.ts";

const REPORT = [
  "VERDICT: PASS",
  "CONTRADICTION: no",
  "BLOCKERS: 0",
  "",
  "P2-1 [mutation-restore-receipt-missing] 观察项。",
  "N1 [assembler-equivalence-self-referential] 观察项。",
].join("\n");

export default defineScenario(
  leg({
    name: "declared-zero-blockers-keeps-pass",
    results: [workerOk(0), review(0, REPORT)],
    checks: {
      "an-anchored-zero-count-keeps-the-pass": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("BLOCKERS: 0 must keep the PASS, saw " + statusOf(context));
        const report = context.result.value as Record<string, unknown>;
        if (report["ok"] !== true) assert.fail("the run must report ok=true");
      },
    },
  }),
);
