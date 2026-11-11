/**
 * R15 #33 首例 + #30 路径单源：
 *   1) 每一个 task 都是非空字符串（数组 brief 必须按行 join，不能被当成数组派发）；
 *   2) 每个派发都带**绝对** output 绑定，且按轮次分文件；
 *   3) reviewer 任务书只给报告目录（唯一派生），不给宿主手拼的文件名。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { EVROOT, KEY, everyDispatchShape, leg, pass, reportPath, review, reviewKey, taskOfCall, workerOk, workKey } from "./definition.ts";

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
        if (!task.includes("LivingMemory#166")) assert.fail("the ticket ref must reach the writer");
        if (!task.includes("确定性原始历史提取器")) assert.fail("the host brief must reach the writer");
        if (task.split("\n").length < 10) assert.fail("an array brief must be joined into a multi-line string, not stringified as one line");
      },
      "reviewer-task-points-at-the-derived-report-dir": (context: CheckContext) => {
        const task = taskOfCall(context, reviewKey(0));
        const dir = EVROOT + "/" + KEY + "/reports";
        if (!task.includes(dir)) assert.fail("reviewer task must name the derived report dir " + dir);
        if (task.includes(reportPath("review", 0))) assert.fail("reviewer must not be handed its own output path as an input; the dir is the single source");
      },
      "report-bindings-are-absolute-and-distinct": (context: CheckContext) => {
        const bindings = context.calls.map((call) => String((call.params as Record<string, unknown>)["output"]));
        if (bindings.length !== 2) assert.fail("two dispatches expected, saw " + bindings.length);
        if (bindings[0] !== reportPath("work", 0)) assert.fail("work binding mismatch: " + bindings[0]);
        if (bindings[1] !== reportPath("review", 0)) assert.fail("review binding mismatch: " + bindings[1]);
        for (const b of bindings) if (!b.startsWith("/")) assert.fail("binding must be absolute: " + b);
      },
      "the-gate-list-renders-commands-not-objects": (context: CheckContext) => {
        const task = taskOfCall(context, workKey(0));
        if (task.includes("[object Object]")) assert.fail("a structured gate entry must render its cmd, not [object Object]");
        if (!task.includes("bash scripts/test.sh")) assert.fail("the gate commands must reach the writer");
      },
      "the-reviewer-is-told-not-to-rerun-the-gates": (context: CheckContext) => {
        const task = taskOfCall(context, reviewKey(0));
        if (!task.includes("不重跑")) assert.fail("the reviewer contract must say it does not rerun the full gates");
      },
    },
  }),
);
