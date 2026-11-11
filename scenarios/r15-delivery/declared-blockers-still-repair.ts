/**
 * R15 回归（LivingMemory#172 r0 真机）：**声明了阻断项但编号不是契约里的 `B` 前缀**时，
 * 判词仍是「可修的 FAIL」，必须进修复轮，不许硬停成 INCOHERENT。
 *
 * 真机现场：`VERDICT: FAIL` + `blockers_count: 1` + 阻断项写成 `### B1 …` / `P1 …`；
 * 旧载体解析出 0 条缺陷却声明 1 条 ⇒ 判 INCOHERENT ⇒ 循环失去修复轮（#172 真机 r0 就此停）。
 * 现契约：计数不一致只记 `countMismatch`，并用声明数参与熔断签名，**不硬停**。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { fixKey, fixOk, leg, pass, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

const REPORT = [
  "VERDICT: FAIL",
  "CONTRADICTION: no",
  "role: reviewer",
  "blockers_count: 1",
  "warnings_count: 4",
  "",
  "P1 [db-name-salt-wiring] 库名盐只覆盖一个夹具模块，2 个已注册 e2e 目标仍 pid 裸拼库名。",
].join("\n");

export default defineScenario(
  leg({
    name: "declared-blockers-still-repair",
    results: [workerOk(0), review(0, REPORT), fixOk(1), review(1, pass())],
    checks: {
      "a-declared-but-unparsed-blocker-is-still-repairable": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0), fixKey(1), reviewKey(1)]);
      },
      "the-lane-ends-pass-after-the-repair": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must repair and end PASS, saw " + statusOf(context));
      },
    },
  }),
);
