/**
 * R14 · Aether#554 verify-only 轮（载体判据修复后的复验；禁改代码，reviewRounds=0）。
 *
 * 钉住："复验轮"与"重施工"是两件事：任务书必须明说禁止改动、必须交代上一轮 PASS 的报告指针、
 * 且 reviewRounds 收到 0（不给修复轮，发现真问题只能停下写评论）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf } from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-554";
const RUN_TAG = "pgclean-w2b-a554-verify";
const EV = "/mnt/tmp/tmp/a554v";
const WORK = "work-B0-" + RUN_TAG + "-R0";
const REVIEW = "review-B0-" + RUN_TAG + "-R0";
const GATE1 = "bash scripts/test.sh -- test -p aether-gateway --lib usage_cleanup";
const GATE2 = "bash scripts/guards/file_size_budget_guard.sh --check";
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-gateway --lib usage_cleanup -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_task -- --nocapture", timeout: 900 },
];
const BRIEF = "这是 **verify-only 轮**：上一轮 reviewer 已在 HEAD 5f46fba76 判 PASS（报告指针 /mnt/tmp/tmp/a554r3/B0/reports/review-round-0.md），机器判 INCOHERENT 是载体判据缺陷（Aether#558，已修并合流）。\n本轮**禁止任何源码 / 测试 / 台账改动**（`git status --porcelain` 必须 0 行；不得新增 commit，除非只是把 /mnt/tmp 证据写进评论）。\n你要做的只有四件：(1) 复核 HEAD 与 lane 完整性（diff 只含本票范围）；(2) 逐条重跑票面门禁 + 两遍全量 test.sh test（第二遍 Compiling=0）+ run_all；(3) 把五件套证据落 /mnt/tmp/tmp/a554v/gate/；(4) 在 Aether#554 留一条收尾评论（命令原文 + rc + 关键输出行 + Compiling 计数 + run_all 三元组 + 残余风险）。\n若真发现必须改代码的问题：**停下**，在 Aether#554 写评论点名，不要在本 lane 内改，也不要为了让门禁变绿而放宽任何东西。\n审查者会对同一 HEAD 做定向实测 + 证据验伪；报告里请写明本轮无代码改动、HEAD 与上一轮相同。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 1, reviewRounds: 0, evidenceRoot: EV },
  lanes: [
    {
      key: "B0",
      ref: "Aether#554",
      cwd: LANE,
      gateCmds: [GATE1, GATE2],
      reviewCmds: REVIEW_CMDS,
      reviewChecks: ["本轮无代码改动", "第二遍 Compiling=0", "B1 判别力仍在", "未放宽断言/台账"],
      workerBriefExtra: BRIEF,
    },
  ],
};

export default defineScenario(
  leg({
    name: "a554-verify",
    argsOverride: ARGS,
    results: [
      { when: { key: WORK }, return: { ok: true, output: "复验完成，无代码改动。", runId: "run-554v-w0", outputReference: EV + "/B0/reports/work-round-0.md" } },
      { when: { key: REVIEW }, return: { ok: true, output: pass(), runId: "run-554v-r0", outputReference: EV + "/B0/reports/review-round-0.md" } },
    ],
    checks: {
      "verify-round-launches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([WORK, REVIEW], context);
      },
      "brief-forbids-code-changes-and-carries-the-prior-pass-pointer": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        for (const needle of ["Aether#554", LANE, GATE1, "/mnt/tmp/tmp/a554r3/B0/reports/review-round-0.md", "verify-only", "禁止任何源码", "Aether#558"]) {
          if (!task.includes(needle)) assert.fail("verify-only task must carry " + JSON.stringify(needle));
        }
      },
      "reviewer-sees-the-no-op-round-clauses": (context: CheckContext) => {
        const task = String((context.calls[1].params as Record<string, unknown>)["task"]);
        for (const entry of REVIEW_CMDS) if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + entry.cmd);
        if (!task.includes("无代码改动")) assert.fail("reviewer task must carry the no-change clause");
      },
      "every-dispatch-is-well-shaped": (context: CheckContext) => {
        everyDispatchShape(context);
      },
      "lane-ends-pass-with-zero-repair-rounds": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS, saw " + statusOf(context));
        if (laneOf(context.result)["rounds"] !== 0) assert.fail("a verify-only round must not spend a repair round");
      },
    },
  }),
);
