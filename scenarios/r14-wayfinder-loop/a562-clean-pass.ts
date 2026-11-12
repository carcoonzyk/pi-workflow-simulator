/**
 * R14 · Aether#562（常规维护覆盖 + 90% 写入保护）真实派发回放。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf } from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-562";
const RUN_TAG = "pgclean-w3b-a562-v1";
const EV = "/mnt/tmp/tmp/a562";
const WORK = "work-E0-" + RUN_TAG + "-R0";
const REVIEW = "review-E0-" + RUN_TAG + "-R0";
const G1 = "bash scripts/test.sh -- test -p aether-gateway --lib storage_maintenance";
const G2 = "bash scripts/guards/file_size_budget_guard.sh --check";
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-gateway --lib storage_maintenance -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_partition -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/guards/file_size_budget_guard.sh --check", timeout: 300 },
];
const BRIEF = "先读 Aether#562 正文全文 + 父票 #539 + 授权评论 9355 + #561 的收口评论（分区形态已就绪：usage_body_blobs_partitioned + 25 月度分区 + 默认分区）。\n测试过滤词钉死 storage_maintenance（gateway 面）；分区回归用 -p aether-data-postgres --lib storage_partition。新测试必须落在这两个过滤域内。\n本票只做两件事：\n  (1) 常规 VACUUM ANALYZE 覆盖 usage_body_blobs **及其 TOAST**，分区形态下必须**覆盖每个分区**；判据要用 pg_stat_user_tables 的 last_vacuum/last_autovacuum（或等价可观测证据）**真断言**，不能只看「代码里调了 vacuum」。\n  (2) 90% 水位降级：新的详细 Body 持久化被暂停/降级，但 usage 行与计费链路**必须完整**（行为断言：降级期间 usage 行数/金额不变、Body 不落库）；恢复水位后自动恢复。\n水位与阈值来源是 #549 的 storage_cleanup_policies/defaults（60/70/80/90/100，可配），不得硬编码新阈值、不得另建第二套配置。\n临时覆盖（防爆）：高权限 + 限时 + 审计；本票只交付**拒绝路径与审计骨架**（缺权限/过期/无审计 ⇒ 拒绝且零副作用），实际覆盖需单独授权。\n降级事件必须落审计（水位、触发值、窗口、恢复时间），且能被 #552 的 overview 面读到（容量总览要显示降级状态）。\n禁止：VACUUM FULL、TRUNCATE、pg_repack（归 #563）；改财务/钱包/支付/结算/审计；自动 DROP/DETACH 分区；改 #548 租约/游标/预览与 #554 灰度闸语义。\n尺寸：新增逻辑下沉同级模块（新文件 <500 行）；被改文件不得超 frozen；file_size 三台账只许同次单调核销。\n新增 Rust 测试会改 scripts/guards/test_ledger.env：按实测上调并附日志。\n证据落 /mnt/tmp/tmp/a562/gate/（五件套）；收尾在 Aether#562 留 OneDev 评论（命令原文 + rc + 关键输出行 + 生产入口 + 红/绿断言 + diffstat 与 wc -l + 残余风险）。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/562.args.json。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 1, reviewRounds: 2, evidenceRoot: EV },
  lanes: [
    { key: "E0", ref: "Aether#562", cwd: LANE, gateCmds: [G1, G2], reviewCmds: REVIEW_CMDS,
      reviewChecks: ["VACUUM ANALYZE 覆盖每个分区（pg_stat_user_tables 观测真值断言，不是「代码调了」）","90% 降级：Body 不落库但 usage 行/计费完整；恢复水位后自动恢复（真跑阈值）","阈值来源是 #549 的策略（不硬编码、不另建配置）","临时覆盖拒绝路径：缺权限/过期/无审计 ⇒ 拒绝且零副作用","降级事件落审计且 overview 可读","未做 VACUUM FULL/TRUNCATE/pg_repack；未改财务域；未自动 DETACH/DROP；test_ledger 按实测重签"],
      workerBriefExtra: BRIEF },
  ],
};

export default defineScenario(
  leg({
    name: "a562-clean-pass",
    argsOverride: ARGS,
    results: [
      { when: { key: WORK }, return: { ok: true, output: "维护覆盖与写入保护完成。", runId: "run-562-w0", outputReference: EV + "/E0/reports/work-round-0.md" } },
      { when: { key: REVIEW }, return: { ok: true, output: pass(), runId: "run-562-r0", outputReference: EV + "/E0/reports/review-round-0.md" } },
    ],
    checks: {
      "a562-launches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([WORK, REVIEW], context);
      },
      "brief-pins-thresholds-coverage-and-forbidden-scope": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        for (const needle of ["Aether#562", LANE, G1, G2, "storage_maintenance", "pg_stat_user_tables", "90%", "#549", "VACUUM FULL", "pg_repack", "overview"]) {
          if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
        }
      },
      "reviewer-gets-the-three-commands-and-observability-clause": (context: CheckContext) => {
        const task = String((context.calls[1].params as Record<string, unknown>)["task"]);
        for (const entry of REVIEW_CMDS) if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + entry.cmd);
        for (const needle of ["pg_stat_user_tables", "90% 降级", "审计"]) if (!task.includes(needle)) assert.fail("reviewer task must carry special check " + JSON.stringify(needle));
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
