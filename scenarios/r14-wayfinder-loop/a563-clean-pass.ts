/**
 * R14 · Aether#563（pg_repack 受控演练 + 物理回收 Runbook）真实派发回放。
 *
 * 钉住"演练票"的边界形状：安全不变量（pg_repack 不得进生产路径）、A/B 量度清单、
 * 失败注入三例、Runbook 要件、以及"上游事实要自己引官方来源"。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf } from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-563";
const RUN_TAG = "pgclean-w3c-a563-v1";
const EV = "/mnt/tmp/tmp/a563";
const WORK = "work-F0-" + RUN_TAG + "-R0";
const REVIEW = "review-F0-" + RUN_TAG + "-R0";
const G1 = "bash scripts/test.sh -- test -p aether-gateway --lib storage_reclaim";
const G2 = "bash scripts/guards/file_size_budget_guard.sh --check";
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-gateway --lib storage_reclaim -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/guards/file_size_budget_guard.sh --check", timeout: 300 },
];
const BRIEF = "先读 Aether#563 正文全文 + 父票 #539 + 人类授权评论 9355（隔离环境可做 pg_repack 受控 A/B；生产写操作与自动执行仍禁止）+ #532 决议。\n**上游事实必须自己复核并引用官方来源**（宿主初检只作线索，不作依据）：pg_repack 1.5.1+ 支持 PostgreSQL 17、当前最新 1.5.3；1.5.3 把全表 repack 的目标表锁从 ACCESS SHARE 改为 SHARE UPDATE EXCLUSIVE（会与长事务/DDL 冲突）；--only-indexes 失败会自动清理临时索引；Debian 包 postgresql-17-repack / RHEL pg_repack_17。把复核到的文档 URL 与关键原文写进报告。\n测试过滤词钉死 storage_reclaim：新测试必须命中 `-p aether-gateway --lib storage_reclaim`。\n本票三件事：\n  (1) **可判定的安全不变量（代码面）**：加一条 census 判据 —— pg_repack 只允许出现在「演练脚本 / 文档 / 测试」域，**绝不允许**出现在生产启动、定时任务、清理执行路径里（否则等于自动执行物理回收）。这条要有正向白名单与反向注入负控（往生产路径注入一行 pg_repack ⇒ 点名红）。\n  (2) **受控 A/B 演练**（隔离库 + 专用测试镜像变体，不得静默改默认门禁镜像）：VACUUM ANALYZE（只复用）vs pg_repack（真缩盘）；前后记录 pg_total_relation_size（表/TOAST/索引）、pg_database_size、文件系统占用、WAL 增量、锁等待采样、额外临时空间、耗时；失败注入三例（中途 kill / 锁冲突 / 空间不足）与恢复路径。证据与报告落 /mnt/tmp/tmp/a563/drill/。\n  (3) **Runbook**：前置检查（备份、低峰窗口、空间预检、锁/WAL 预算）、执行步骤、二次确认、失败回滚、验收指标、以及「生产手动触发需单独授权」的明文要求；另给**逻辑删除量 vs 物理释放**的实测方法与报告口径（复用 #536/#549 的 logical_bytes / PhysicalRelease::NotMeasured）。\n禁止：生产库任何写操作；自动安装扩展到生产镜像；把 pg_repack 写进生产代码路径；VACUUM FULL 自动化；改 #548 租约/游标/预览与 #554 灰度闸语义。\n尺寸：新文件 <500 行；被改文件不得超 frozen；新增 Rust 测试按实测重签 test_ledger.env。\n证据落 /mnt/tmp/tmp/a563/gate/（五件套）；收尾在 Aether#563 留 OneDev 评论（命令原文 + rc + 关键输出行 + 演练前后实测数字 + 失败注入结果 + 上游文档引用 + 残余风险）。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/563.args.json。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 1, reviewRounds: 2, evidenceRoot: EV },
  lanes: [
    { key: "F0", ref: "Aether#563", cwd: LANE, gateCmds: [G1, G2], reviewCmds: REVIEW_CMDS,
      reviewChecks: ["安全不变量有牙：往生产路径注入 pg_repack ⇒ census 点名红；演练/文档域不被误伤","A/B 演练数字自洽：前后 pg_total_relation_size（表/TOAST/索引）、pg_database_size、文件系统、WAL 增量、锁等待、临时空间、耗时；逻辑删除量与物理释放分账","失败注入三例（kill / 锁冲突 / 空间不足）都有恢复路径与实测证据","Runbook 可被另一工程师照做：前置检查、执行、二次确认、回滚、验收指标、生产需单独授权","未碰生产库、未自动安装到生产镜像、未把 pg_repack 写进生产代码路径；上游事实有官方来源引用"], workerBriefExtra: BRIEF },
  ],
};

export default defineScenario(
  leg({
    name: "a563-clean-pass",
    argsOverride: ARGS,
    results: [
      { when: { key: WORK }, return: { ok: true, output: "演练与 Runbook 完成。", runId: "run-563-w0", outputReference: EV + "/F0/reports/work-round-0.md" } },
      { when: { key: REVIEW }, return: { ok: true, output: pass(), runId: "run-563-r0", outputReference: EV + "/F0/reports/review-round-0.md" } },
    ],
    checks: {
      "a563-launches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([WORK, REVIEW], context);
      },
      "brief-pins-the-safety-invariant-and-the-measurement-list": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        for (const needle of ["Aether#563", LANE, G1, G2, "storage_reclaim", "pg_repack", "VACUUM ANALYZE", "pg_total_relation_size", "WAL", "锁等待", "失败注入", "Runbook", "9355"]) {
          if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
        }
      },
      "reviewer-gets-the-safety-and-accounting-clauses": (context: CheckContext) => {
        const task = String((context.calls[1].params as Record<string, unknown>)["task"]);
        for (const entry of REVIEW_CMDS) if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + entry.cmd);
        for (const needle of ["pg_repack", "分账", "失败注入", "Runbook"]) if (!task.includes(needle)) assert.fail("reviewer task must carry special check " + JSON.stringify(needle));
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
