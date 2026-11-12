/**
 * R14 · Aether#555（内置工具页面迁移 + 旧入口退役）真实派发回放。
 *
 * args 与 /mnt/tmp/a555.args.json 一致。钉住"前端票"的执行面形状：
 * 四条门禁（type-check / vitest / vite build / file_size）、页面粒度清单、巨石拆分前提、
 * 旧入口退役的三处落点、以及"断言真行为、不许拿路由存在性冒充功能"。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf } from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-555";
const RUN_TAG = "pgclean-w2c-a555-v1";
const EV = "/mnt/tmp/tmp/a555";
const WORK = "work-C0-" + RUN_TAG + "-R0";
const REVIEW = "review-C0-" + RUN_TAG + "-R0";
const G1 = "cd frontend && npm run type-check";
const G2 = "cd frontend && npm run test:run";
const G3 = "cd frontend && npx vite build";
const G4 = "bash scripts/guards/file_size_budget_guard.sh --check";
const REVIEW_CMDS = [
  { cmd: "cd frontend && npm run test:run -- src/views/admin/storage-cleanup", timeout: 600 },
  { cmd: "cd frontend && npm run type-check", timeout: 900 },
  { cmd: "bash scripts/guards/file_size_budget_guard.sh --check", timeout: 300 },
];
const BRIEF = "先读 Aether#555 正文全文（注意 scope 已收窄：注销用户批量清理已移出本票，归 Aether#559）+ #534 决议 + #552/#554 的收口评论（后端面已就绪）。\nlane 里 frontend/node_modules 已由宿主预置（真实拷贝，不是符号链接）；不要 npm install / 不要改 package.json。\n三件硬要求：\n  (1) 拆巨石：CleanupPolicySection.vue(563) 与 ManualCleanupConfirmDialog.vue(562) 必须先拆成同级小模块（<300 行基准，>500 无条件拆），再迁移；禁止整文件搬进新页面。\n  (2) 旧入口退役：SystemSettings.vue 的清理编辑区改为只读说明 + 跳转内置工具；旧的 12 个 props / 8 个 emit 链与 api/admin.ts 里仅供旧编辑面用的类型一并清理；旧配置仍由后端 legacy 继承读取，UI 不再二次编辑。\n  (3) 前端独立测试：frontend/src/views/admin/storage-cleanup/__tests__/ 下用 vitest + mock API 断言真实行为，禁止用「路由存在 / 组件挂载」冒充功能。\n页面粒度：容量总览（预算/水位/观测域逻辑字节/tier 占用/财务只读占用）/ 用户与组策略（字段级继承 + 来源标注）/ 类别·时间窗·Key 筛选 / 预览（shadow 与执行一致性）/ 任务中心（进度/暂停恢复/失败重试）。\n必须覆盖的判据（每条都要真断言）：策略继承来源逐字段显示；预览→执行请求携带同一个 preview id（不是重新预览）；只读账号的变更入口 disabled/不可见**且点击不发请求**；请求失败/超时/任务中断后的 UI 恢复；shadow 语义（后端返回 shadow 时不得显示「已清理 N 条」）。\n权限：UI 呈现必须与后端一致（只读 admin:system:read / 变更 admin:system:admin），但后端是权威，前端隐藏只是体验。\n禁止：新增清理引擎、改后端语义、动租约/游标/预览不变量、物理回收/分区 UI（#539）、删个人资料。\n门禁四条全部要过：`cd frontend && npm run type-check`、`cd frontend && npm run test:run`、`cd frontend && npx vite build`、`bash scripts/guards/file_size_budget_guard.sh --check`。注意 `npm run build` 会跑 prebuild 的 sync:vscodex（会写 aether-vscodex 并可能联网），所以用 `npx vite build` 直接构建。\n证据落 /mnt/tmp/tmp/a555/gate/（五件套）；收尾在 Aether#555 留 OneDev 评论（命令原文 + rc + 关键输出行 + 新页面/新模块清单 + wc -l + 残余风险），并写清哪些旧控件被移除。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/555.args.json。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 1, reviewRounds: 2, evidenceRoot: EV },
  lanes: [
    {
      key: "C0",
      ref: "Aether#555",
      cwd: LANE,
      gateCmds: [G1, G2, G3, G4],
      reviewCmds: REVIEW_CMDS,
      reviewChecks: ["预览→执行携带同一 preview id：断言请求体（不是只看 UI 文案）","只读账号：变更入口不可用且点击零请求（spy 断言未被调用）","shadow 语义：后端返回 shadow 时不得显示「已清理 N 条」","旧入口退役：SystemSettings 的 DOM 里不再有可编辑清理输入（断言控件缺席，不是断言组件存在）","巨石已拆：被改/新增文件 wc -l <500，CleanupPolicySection(563) 与 ManualCleanupConfirmDialog(562) 不再存在或已 <500","未改后端语义/未新增清理引擎；前端门禁四条实跑 rc=0"],
      workerBriefExtra: BRIEF,
    },
  ],
};

export default defineScenario(
  leg({
    name: "a555-clean-pass",
    argsOverride: ARGS,
    results: [
      { when: { key: WORK }, return: { ok: true, output: "页面迁移完成。", runId: "run-555-w0", outputReference: EV + "/C0/reports/work-round-0.md" } },
      { when: { key: REVIEW }, return: { ok: true, output: pass(), runId: "run-555-r0", outputReference: EV + "/C0/reports/review-round-0.md" } },
    ],
    checks: {
      "a555-launches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([WORK, REVIEW], context);
      },
      "brief-carries-the-four-gates-and-the-granularity-list": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        for (const needle of ["Aether#555", LANE, G1, G2, G3, G4, "Aether#559", "CleanupPolicySection.vue", "SystemSettings.vue", "preview id", "shadow"]) {
          if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
        }
      },
      "reviewer-gets-the-behavior-clauses-not-merely-route-existence": (context: CheckContext) => {
        const task = String((context.calls[1].params as Record<string, unknown>)["task"]);
        for (const entry of REVIEW_CMDS) if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + entry.cmd);
        for (const needle of ["preview id", "零请求", "shadow", "DOM"]) {
          if (!task.includes(needle)) assert.fail("reviewer task must carry special check " + JSON.stringify(needle));
        }
      },
      "every-dispatch-is-well-shaped": (context: CheckContext) => {
        everyDispatchShape(context);
      },
      "lane-ends-pass-without-repair": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane must end PASS, saw " + statusOf(context));
        if (laneOf(context.result)["rounds"] !== 0) assert.fail("first-round PASS must not spend a repair round");
      },
    },
  }),
);
