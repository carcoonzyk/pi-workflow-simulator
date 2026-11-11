/**
 * R15 #30 派生路径 + #32 有界修复 + L8 resume 契约：
 * 首轮 FAIL ⇒ 修复轮拿**文件指针**（不是转述）且以 resume 续跑 ⇒ 次轮 PASS。
 *
 * 钉住：
 *   1) 修复轮参数里 `resume` 是首轮 runId，且**不得同时出现 `agent`**
 *      —— pi-subagents 真机契约是二者互斥（`runs.run resume and agent are mutually exclusive`）。
 *   2) 修复任务书携带上一轮报告路径，**不携带**报告正文（文件指针，不是宿主转述）。
 *   3) 报告绑定按轮次分文件，绝不复用同一路径（#30）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { fail, fixKey, fixOk, leg, paramsOfCall, pass, reportPath, review, reviewKey, statusOf, taskOfCall, workerOk, workKey } from "./definition.ts";

const MARKER = "REVIEW-BODY-ONLY-TOKEN-7f3c";
const B1 = "B1 [raw-history-attribution] 子代理独立会话被计进主历史（" + MARKER + "）";

export default defineScenario(
  leg({
    name: "fail-then-repair-pass",
    results: [workerOk(0), review(0, fail([B1])), fixOk(1), review(1, pass())],
    checks: {
      "rounds-run-work-review-fix-review": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0), fixKey(1), reviewKey(1)]);
      },
      "repair-resumes-the-writer-and-never-sends-agent-with-resume": (context: CheckContext) => {
        const params = paramsOfCall(context, fixKey(1));
        if (params["resume"] !== "run-worker-0") {
          assert.fail("repair must resume the first writer (run-worker-0), saw " + JSON.stringify(params["resume"]));
        }
        if (Object.prototype.hasOwnProperty.call(params, "agent")) {
          assert.fail("a resumed dispatch must NOT carry agent: the real kernel rejects 'resume and agent are mutually exclusive'");
        }
        const first = paramsOfCall(context, workKey(0));
        if (first["agent"] !== "worker") assert.fail("a fresh dispatch must still carry agent=worker");
        const report = context.result.value as Record<string, unknown>;
        const lane = (report["results"] as Record<string, unknown>[])[0];
        if (lane["rounds"] !== 1) assert.fail("one repair round expected, saw " + JSON.stringify(lane["rounds"]));
      },
      "repair-gets-the-report-pointer-not-a-paraphrase": (context: CheckContext) => {
        const task = taskOfCall(context, fixKey(1));
        if (!task.includes(reportPath("review", 0))) {
          assert.fail("the repair task must carry the review report path " + reportPath("review", 0));
        }
        if (task.includes(MARKER)) {
          assert.fail("the repair task must not re-narrate the review body: a pointer, not a paraphrase");
        }
      },
      "report-bindings-are-per-round-and-never-reused": (context: CheckContext) => {
        const bindings = context.calls.map((call) => String((call.params as Record<string, unknown>)["output"]));
        if (new Set(bindings).size !== bindings.length) {
          assert.fail("every dispatch must bind its own report path, saw " + JSON.stringify(bindings));
        }
        if (bindings.indexOf(reportPath("review", 0)) < 0) assert.fail("round-0 review binding missing");
        if (bindings.indexOf(reportPath("review", 1)) < 0) assert.fail("round-1 review binding missing");
      },
      "lane-ends-pass": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS after the repair, saw " + statusOf(context));
      },
    },
  }),
);
