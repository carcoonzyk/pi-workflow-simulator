/**
 * R14 #30 派生路径 + #32 有界修复 + L8 resume 契约：
 * 首轮 FAIL ⇒ 修复轮拿**文件指针**（不是转述）且以 resume 续跑 ⇒ 次轮 PASS。
 *
 * 钉住：
 *   1) 修复轮参数里 `resume` 是首轮 runId，且**不得同时出现 `agent`**
 *      —— pi-subagents 真机契约是二者互斥（`runs.run resume and agent are mutually exclusive`）；
 *      违反它时真机在派发前就拒绝，整个修复路径 100% 挂掉（Aether#553 反转铁证）。
 *   2) 修复任务书携带上一轮报告路径，**不携带**报告正文（文件指针，不是宿主转述）。
 *   3) 每轮报告绑定按轮次分文件，绝不复用同一路径。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, fail, pass, reportPath, review, reviewKey, statusOf, taskOfCall, workerOk, workKey } from "./definition.ts";

const MARKER = "REVIEW-BODY-ONLY-TOKEN-7f3c";
const FIX_KEY = "fix-A0-pgclean-w2a-a552-v1-R1";

export default defineScenario(
  leg({
    name: "fail-then-repair-pass",
    results: [
      workerOk(0),
      review(0, fail(["B1 [ledger-cascade] 观测清理误删结算挂点（" + MARKER + "）"])),
      { when: { key: FIX_KEY }, return: { ok: true, output: "已按报告修复。", runId: "run-worker-1", outputReference: reportPath("fix", 1) } },
      review(1, pass()),
    ],
    checks: {
      "rounds-run-work-review-fix-review": (context: CheckContext) => {
        assertSequence([workKey(0), reviewKey(0), FIX_KEY, reviewKey(1)], context);
      },
      "repair-resumes-the-writer-and-never-sends-agent-with-resume": (context: CheckContext) => {
        const call = context.calls.find((c) => c.key === FIX_KEY);
        if (!call) assert.fail("the repair dispatch is missing");
        const params = call.params as Record<string, unknown>;
        if (params["resume"] !== "run-worker-0") {
          assert.fail("repair must resume the first writer (run-worker-0), saw " + JSON.stringify(params["resume"]));
        }
        if (Object.prototype.hasOwnProperty.call(params, "agent")) {
          assert.fail("a resumed dispatch must NOT carry agent: the real kernel rejects 'resume and agent are mutually exclusive'");
        }
        const first = context.calls[0].params as Record<string, unknown>;
        if (first["agent"] !== "worker") assert.fail("a fresh dispatch must still carry agent=worker");
        const lane = ((context.result.value as Record<string, unknown>)["results"] as Record<string, unknown>[])[0];
        if (lane["resumeFallback"] !== 0) assert.fail("a resume-capable repair must not count as a fresh fallback");
      },
      "repair-gets-the-report-pointer-not-a-paraphrase": (context: CheckContext) => {
        const task = taskOfCall(context, FIX_KEY);
        if (!task.includes(reportPath("review", 0))) {
          assert.fail("repair task must carry the previous review report path " + reportPath("review", 0));
        }
        if (task.includes(MARKER)) {
          assert.fail("repair task must not paste the review body; the pointer is the contract");
        }
      },
      "report-bindings-are-per-round-files": (context: CheckContext) => {
        const bindings = context.calls.map((c) => String((c.params as Record<string, unknown>)["output"]));
        const want = [reportPath("work", 0), reportPath("review", 0), reportPath("fix", 1), reportPath("review", 1)];
        if (bindings.length !== want.length) assert.fail("four dispatches expected, saw " + bindings.length);
        for (let i = 0; i < want.length; i++) {
          if (bindings[i] !== want[i]) assert.fail("binding[" + i + "] must be " + want[i] + ", saw " + bindings[i]);
        }
        if (new Set(bindings).size !== bindings.length) assert.fail("two dispatches must never share one report path");
      },
      "lane-ends-pass-after-one-repair": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS, saw " + statusOf(context));
      },
    },
  }),
);
