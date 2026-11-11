/**
 * R15 #34 反向：同一个位置编号换了机制名 ⇒ 是**另一件事**，不许判 STALLED。
 * 载体必须继续消耗修复轮，直到 PASS（这里是第 3 轮）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { fail, fixKey, fixOk, leg, pass, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

export default defineScenario(
  leg({
    name: "slug-change-continues",
    results: [
      workerOk(0),
      review(0, fail(["B1 [raw-history-attribution] 子代理独立会话被计进主历史"])),
      fixOk(1),
      review(1, fail(["B1 [content-hash-dedupe] 同一条原始记录被追加两次"])),
      fixOk(2),
      review(2, pass()),
    ],
    checks: {
      "a-different-mechanism-under-the-same-id-does-not-stall": (context: CheckContext) => {
        const status = statusOf(context);
        if (status === "STALLED") assert.fail("B1 changed mechanism name; that is a different defect and must not be reported as no-progress");
        if (status !== "PASS") assert.fail("lane must keep going to PASS, saw " + status);
      },
      "two-repairs-are-spent-before-pass": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0), fixKey(1), reviewKey(1), fixKey(2), reviewKey(2)]);
      },
      "the-second-repair-still-resumes-the-same-writer": (context: CheckContext) => {
        const params = (context.calls[4].params as Record<string, unknown>);
        if (params["resume"] !== "run-worker-1") assert.fail("second repair must resume the latest successful writer, saw " + JSON.stringify(params["resume"]));
      },
    },
  }),
);
