/**
 * R14 · Aether#554（自动清理收口 + 影子/灰度/回滚）真实派发回放。
 *
 * args 与 /mnt/tmp/a554.args.json 一致。钉住的是"这一票真的会被派出去"的形状：
 * 票号 / 自己的 worktree / 两条过滤域门禁 / 一手收口调用链 / 灰度闸四条不变量 /
 * 禁止续堆 workers.rs —— 以及所有派发参数形状合法（非空字符串 task、绝对 output、零 model）。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf } from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-554";
const RUN_TAG = "pgclean-w2b-a554-v1";
const EV = "/mnt/tmp/tmp/a554";
const WORK = "work-B0-" + RUN_TAG + "-R0";
const REVIEW = "review-B0-" + RUN_TAG + "-R0";

const GATE1 = "bash scripts/test.sh -- test -p aether-gateway --lib usage_cleanup";
const GATE2 = "bash scripts/guards/file_size_budget_guard.sh --check";
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-gateway --lib usage_cleanup -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_task -- --nocapture", timeout: 900 },
];
const BRIEF = [
  "先读 Aether#554 正文全文 + 评论 9425（一手调用链） + #548/#549 的收口评论 + #534 决议。",
  "测试过滤词钉死：gateway 面 -p aether-gateway --lib usage_cleanup；租约/游标面 -p aether-data-postgres --lib storage_task。",
  "本票只做：自动路径收口 + 灰度闸（enabled / mode=shadow|enforce / batchLimit / maxBytesPerRun / rollback）+ 旧开关兼容 + 旧手动入口委托同一 service。",
  "禁止：做前端（#555）、物理回收/分区（#539）、改 #548 的租约/游标/预览不变量、把 records_deleted 复用成行删除数。",
  "收口点一手事实：system_routes.rs:855 → maintenance/runtime/runners.rs:319 → run_manual_usage_cleanup_once 直接删观测投影、不取租约不消费预览。",
  "灰度闸必须是后端强制：enabled=false ⇒ 零派发；mode=shadow ⇒ 零删除；rollback ⇒ 下一轮零派发且不暴力杀在飞任务。",
  "workers.rs 864 行已超 800：新逻辑下沉同级模块（新文件 <500 行）。",
  "新增 Rust 测试会改 scripts/guards/test_ledger.env：只许按实测上调并附日志。",
  "收尾必须在 Aether#554 留 OneDev 评论（命令原文 + rc + 关键输出行 + 生产入口 + 红/绿断言 + diffstat + 残余风险）。",
];

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 1, reviewRounds: 2, evidenceRoot: EV },
  lanes: [
    {
      key: "B0",
      ref: "Aether#554",
      cwd: LANE,
      gateCmds: [GATE1, GATE2],
      reviewCmds: REVIEW_CMDS,
      reviewChecks: ["shadow 零删除", "enabled=false 零派发", "rollback 下一轮零派发", "旧手动入口走同一 service"],
      workerBriefExtra: BRIEF,
    },
  ],
};

export default defineScenario(
  leg({
    name: "a554-clean-pass",
    argsOverride: ARGS,
    results: [
      { when: { key: WORK }, return: { ok: true, output: "施工完成。", runId: "run-554-w0", outputReference: EV + "/B0/reports/work-round-0.md" } },
      { when: { key: REVIEW }, return: { ok: true, output: pass(), runId: "run-554-r0", outputReference: EV + "/B0/reports/review-round-0.md" } },
    ],
    checks: {
      "a554-dispatches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([WORK, REVIEW], context);
      },
      "worker-brief-carries-ticket-lane-gates-and-the-call-chain": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        for (const needle of ["Aether#554", LANE, GATE1, GATE2, "runners.rs:319", "shadow", "rollback", "records_deleted"]) {
          if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
        }
      },
      "reviewer-gets-both-filter-domains": (context: CheckContext) => {
        const task = String((context.calls[1].params as Record<string, unknown>)["task"]);
        for (const entry of REVIEW_CMDS) {
          if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + JSON.stringify(entry.cmd));
        }
      },
      "every-dispatch-is-well-shaped": (context: CheckContext) => {
        everyDispatchShape(context);
      },
      "lane-ends-pass-without-a-repair-round": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS, saw " + statusOf(context));
        if (laneOf(context.result)["rounds"] !== 0) assert.fail("a first-round PASS must not spend a repair round");
      },
    },
  }),
);
