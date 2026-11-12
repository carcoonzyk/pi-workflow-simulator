/**
 * R14 · Aether#561（观测 Body 时间分区演进）真实派发回放。
 *
 * 这一腿钉住"隔离环境演练票"的形状：票号/自己的 worktree/固定过滤域/迁移锚/
 * 六条演练不变量/禁止项（生产、pg_repack、90% 保护）必须逐字进任务书，
 * 并且所有派发参数形状合法。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf } from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-561";
const RUN_TAG = "pgclean-w3a-a561-v1";
const EV = "/mnt/tmp/tmp/a561";
const WORK = "work-D0-" + RUN_TAG + "-R0";
const REVIEW = "review-D0-" + RUN_TAG + "-R0";
const G1 = "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_partition";
const G2 = "bash scripts/guards/file_size_budget_guard.sh --check";
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_partition -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/guards/file_size_budget_guard.sh --check", timeout: 300 },
];
const BRIEF = "先读 Aether#561 正文全文 + 父票 Aether#539 + 人类授权评论 9355（隔离环境可做分区全流程与回滚演练；生产写操作仍禁止）+ #532 决议。\n测试过滤词钉死 storage_partition：新测试必须命中 `-p aether-data-postgres --lib storage_partition`。\n硬事实（宿主实测）：\n  · 迁移锚 `crates/aether-data/runtime/src/lifecycle/migrate/tests.rs:1504` 的 SIGNED_UP_MIGRATION_COUNT = 70，新增迁移必须同票 +N（#536 装的就是这个锚）。\n  · 现有迁移最新到 20261112000000_*；新迁移按既有命名规范顺延，禁改历史迁移。\n  · 观测 Body 表是 usage_body_blobs（约 139GB 含 TOAST）；候选驱动必须走 usage 的 (user_id, created_at, id)，禁全表扫 blobs。\n必须交付的演练（隔离库，脚本与报告落 /mnt/tmp/tmp/a561/drill/）：分区键、唯一约束含分区键、读写路由、回填一致性（行数 + 有序 md5 相等）、切换锁级别与锁等待采样、过期分区 DETACH/DROP 后不再接受新写入（越界写必须落默认分区，不得丢）、回滚路径且回滚后读写行为与分区前一致。\n每步记录：耗时、pg_locks 采样、pg_total_relation_size（表/TOAST/索引）、pg_database_size、文件系统占用；逻辑删除量与物理释放必须分账（复用 #536/#549 的 logical_bytes / PhysicalRelease::NotMeasured）。\n禁止：碰生产库；自动 DROP/DETACH；pg_repack（归 #563）；90% 写入保护（归 #562）；改 #548 租约/游标/预览不变量；改 #554 灰度闸语义。\n尺寸：新增逻辑下沉同级模块（新文件 <500 行）；被改文件不得超 frozen；file_size 三台账只允许同次单调核销。\n新增 Rust 测试会改 scripts/guards/test_ledger.env：按实测上调并附日志。\n证据落 /mnt/tmp/tmp/a561/gate/（五件套）；收尾在 Aether#561 留 OneDev 评论（命令原文 + rc + 关键输出行 + 演练报告摘要 + 回滚演练结果 + git diff --stat 与 wc -l + 残余风险）。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/561.args.json。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 1, reviewRounds: 2, evidenceRoot: EV },
  lanes: [
    {
      key: "D0",
      ref: "Aether#561",
      cwd: LANE,
      gateCmds: [G1, G2],
      reviewCmds: REVIEW_CMDS,
      reviewChecks: ["回填一致性", "切换锁", "过期分区", "回滚", "分账", "未碰生产"],
      workerBriefExtra: BRIEF,
    },
  ],
};

export default defineScenario(
  leg({
    name: "a561-clean-pass",
    argsOverride: ARGS,
    results: [
      { when: { key: WORK }, return: { ok: true, output: "分区演进与演练完成。", runId: "run-561-w0", outputReference: EV + "/D0/reports/work-round-0.md" } },
      { when: { key: REVIEW }, return: { ok: true, output: pass(), runId: "run-561-r0", outputReference: EV + "/D0/reports/review-round-0.md" } },
    ],
    checks: {
      "a561-launches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([WORK, REVIEW], context);
      },
      "brief-pins-the-filter-domain-migration-anchor-and-forbidden-scope": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        for (const needle of ["Aether#561", LANE, G1, G2, "storage_partition", "SIGNED_UP_MIGRATION_COUNT", "usage_body_blobs", "pg_total_relation_size", "回滚", "默认分区", "pg_repack", "9355"]) {
          if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
        }
      },
      "reviewer-gets-the-drill-clauses": (context: CheckContext) => {
        const task = String((context.calls[1].params as Record<string, unknown>)["task"]);
        for (const entry of REVIEW_CMDS) if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + entry.cmd);
        for (const needle of ["回填一致性", "切换锁", "回滚", "分账"]) if (!task.includes(needle)) assert.fail("reviewer task must carry special check " + JSON.stringify(needle));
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
