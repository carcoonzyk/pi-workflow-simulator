/**
 * R14 #33 首例 + #30 路径单源：
 *   1) 每一个 task 都是非空字符串（数组 brief 必须按行 join，不能被当成数组派发）；
 *   2) 每个派发都带**绝对** output 绑定，且按轮次分文件；
 *   3) reviewer 任务书只给报告目录（唯一派生），不给宿主手拼的文件名。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, EVROOT, KEY, everyDispatchShape, pass, reportPath, review, reviewKey, taskOfCall, workerOk, workKey } from "./definition.ts";

export default defineScenario(
  leg({
    name: "task-shape-and-paths",
    results: [workerOk(0), review(0, pass())],
    checks: {
      "every-dispatch-carries-a-non-empty-string-task": (context: CheckContext) => {
        everyDispatchShape(context);
      },
      "the-array-brief-is-joined-by-lines": (context: CheckContext) => {
        const task = taskOfCall(context, workKey(0));
        if (!task.includes("先读 Aether#552 正文全文")) assert.fail("the brief must reach the writer");
        if (!task.includes("\\n") && task.split("\n").length < 10) {
          assert.fail("an array brief must be joined into a multi-line string, not stringified as one line");
        }
      },
      "reviewer-task-points-at-the-derived-report-dir": (context: CheckContext) => {
        const task = taskOfCall(context, reviewKey(0));
        const dir = EVROOT + "/" + KEY + "/reports";
        if (!task.includes(dir)) assert.fail("reviewer task must name the derived report dir " + dir);
      },
      "report-bindings-are-absolute-and-distinct": (context: CheckContext) => {
        const bindings = context.calls.map((c) => String((c.params as Record<string, unknown>)["output"]));
        if (bindings.length !== 2) assert.fail("two dispatches expected, saw " + bindings.length);
        if (bindings[0] !== reportPath("work", 0)) assert.fail("work binding mismatch: " + bindings[0]);
        if (bindings[1] !== reportPath("review", 0)) assert.fail("review binding mismatch: " + bindings[1]);
        if (bindings[0] === bindings[1]) assert.fail("work and review must not share one report path");
        for (const b of bindings) if (!b.startsWith("/")) assert.fail("binding must be absolute: " + b);
      },
    },
  }),
);
