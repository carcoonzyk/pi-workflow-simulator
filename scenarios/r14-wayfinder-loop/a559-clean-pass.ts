/**
 * R14 · Aether#559（注销用户批量观测清理）真实派发回放。
 *
 * 钉住"跨栈危险操作"的形状：四条门禁（后端过滤域 + 前端 type-check + 前端测试 + 尺寸）、
 * 二次确认令牌的四类拒绝、观测域/财务域边界、以及"复用同一任务底座"。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf } from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-559";
const RUN_TAG = "pgclean-w2d-a559-v1";
const EV = "/mnt/tmp/tmp/a559";
const WORK = "work-G0-" + RUN_TAG + "-R0";
const REVIEW = "review-G0-" + RUN_TAG + "-R0";
const G1 = "bash scripts/test.sh -- test -p aether-gateway --lib storage_purge";
const G2 = "cd frontend && npm run type-check";
const G3 = "cd frontend && npm run test:run -- src/views/admin/storage-cleanup";
const G4 = "bash scripts/guards/file_size_budget_guard.sh --check";
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-gateway --lib storage_purge -- --nocapture", timeout: 900 },
  { cmd: "cd frontend && npm run test:run -- src/views/admin/storage-cleanup", timeout: 600 },
  { cmd: "bash scripts/guards/file_size_budget_guard.sh --check", timeout: 300 },
];
const BRIEF = "先读 Aether#559 正文全文 + 父票 #537 + #531（注销用户保留个人信息）/#533（删除边界）决议 + #552/#554/#555 的收口评论。\n后端过滤词钉死 storage_purge（`-p aether-gateway --lib storage_purge`）；前端测试落 frontend/src/views/admin/storage-cleanup/__tests__/。\n核心约束（一条都不能破）：\n  · **只清观测域**（原始/压缩 Body、Headers、HTTP 审计、路由观测）；**个人信息必须保留**（users 行、稳定 user_id 供审计筛选）；财务/钱包/支付/结算/安全审计**逐行不变**。\n  · **复用同一统一任务底座**（#554 的 preview → lease → cursor 语义），禁第二套引擎；执行必须消费不可变预览。\n  · **高危二次确认**：一次性、限时的确认令牌（服务端校验）；缺令牌 / 过期 / 复用 ⇒ 4xx 且**零删除**（请求前后全表行数与 digest 不变，真查库）。\n  · 权限：只读面 admin:system:read；执行面 admin:system:admin，逐次后端校验；越权 ⇒ 403 + 零副作用。\n  · 并发：与自动/手动任务共享租约，不得双持（fence 单调），被接管者写入失败；中断后重启不重删、不跳批。\n前端：在 #555 的页面骨架上加「注销用户批量观测清理」卡片（新模块 <300 行）：只读列出候选注销用户（user_id、观测域字节、最后活动）、预览、二次确认、执行、进度结果；确认文案必须显示将影响的条数与逻辑字节（来自预览快照，不得重算）。\n**禁止**：彻底抹除个人资料；改 #548 租约/游标/预览不变量；改 #554 灰度闸语义；物理回收（#563 已交付，仅 Runbook）。\n尺寸：新文件 <500 行（前端 <300 基准）；被改文件不得超 frozen；file_size 三台账只许同次单调核销；新增 Rust 测试按实测重签 test_ledger.env。\n证据落 /mnt/tmp/tmp/a559/gate/（五件套）；收尾在 Aether#559 留 OneDev 评论（命令原文 + rc + 关键输出行 + 生产入口 + 红/绿断言 + diffstat 与 wc -l + 残余风险）。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/559.args.json。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 1, reviewRounds: 2, evidenceRoot: EV },
  lanes: [
    { key: "G0", ref: "Aether#559", cwd: LANE, gateCmds: [G1, G2, G3, G4], reviewCmds: REVIEW_CMDS,
      reviewChecks: ["只清观测域：users 行与个人信息不变、财务域全列 digest 不变（真查库断言）","二次确认令牌：缺/过期/复用 ⇒ 4xx 且零删除（请求前后行数+digest 不变）","复用统一任务底座：执行消费不可变预览，跨自动/手动不双持租约（fence 单调）","越权 403 + 零副作用；只读面 admin:system:read / 执行面 admin:system:admin","前端确认文案的条数/字节来自预览快照（不是重算）；确认前零请求","未抹除个人资料、未改 #548/#554 不变量；test_ledger 按实测重签"], workerBriefExtra: BRIEF },
  ],
};

export default defineScenario(
  leg({
    name: "a559-clean-pass",
    argsOverride: ARGS,
    results: [
      { when: { key: WORK }, return: { ok: true, output: "批量观测清理与确认令牌完成。", runId: "run-559-w0", outputReference: EV + "/G0/reports/work-round-0.md" } },
      { when: { key: REVIEW }, return: { ok: true, output: pass(), runId: "run-559-r0", outputReference: EV + "/G0/reports/review-round-0.md" } },
    ],
    checks: {
      "a559-launches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([WORK, REVIEW], context);
      },
      "brief-pins-the-four-gates-and-the-danger-boundaries": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        for (const needle of ["Aether#559", LANE, G1, G2, G3, G4, "storage_purge", "个人信息必须保留", "一次性", "digest", "fence", "#531", "#533"]) {
          if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
        }
      },
      "reviewer-gets-the-rejection-and-digest-clauses": (context: CheckContext) => {
        const task = String((context.calls[1].params as Record<string, unknown>)["task"]);
        for (const entry of REVIEW_CMDS) if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + entry.cmd);
        for (const needle of ["digest", "零删除", "fence", "预览快照"]) if (!task.includes(needle)) assert.fail("reviewer task must carry special check " + JSON.stringify(needle));
      },
      "every-dispatch-is-well-shaped": (context: CheckContext) => {
        everyDispatchShape(context);
      },
      "lane-ends-pass": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS, saw " + statusOf(context));
        if (laneOf(context.result)["rounds"] !== 0) assert.fail("first-round PASS must not spend a repair round");
      },
    },
  }),
);
