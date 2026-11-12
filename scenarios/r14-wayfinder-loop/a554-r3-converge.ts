/**
 * R14 · Aether#554 收敛轮（第 3 轮：CAPPED 后按复审处方收敛再派）。
 *
 * 这一腿钉住"收敛轮不是重试"的形状：任务书必须携带上一轮**报告文件指针**与逐条处方，
 * reviewRounds 收到 1（只允许一次修复），且指标（判别力自证 / shadow 不算）必须写进复审项。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf } from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-554";
const RUN_TAG = "pgclean-w2b-a554-r3";
const EV = "/mnt/tmp/tmp/a554r3";
const WORK = "work-B0-" + RUN_TAG + "-R0";
const REVIEW = "review-B0-" + RUN_TAG + "-R0";
const POINTER = "/mnt/tmp/tmp/a554/B0/reports/review-round-2.md";
const GATE1 = "bash scripts/test.sh -- test -p aether-gateway --lib usage_cleanup";
const GATE2 = "bash scripts/guards/file_size_budget_guard.sh --check";
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-gateway --lib usage_cleanup -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_task -- --nocapture", timeout: 900 },
];
const BRIEF = "这是 **CAPPED 之后的收敛轮**（不是重试）：上一轮把根因挖到了「POST body 从未被缓冲」，已修；本轮只剩 review-round-2.md 的 1 个阻断 + 3 条 P2。\n必读文件指针：/mnt/tmp/tmp/a554/B0/reports/review-round-2.md（§5 B1 有逐行生产路径与最小修复处方，别只读摘要）。\nB1 [expired-keys-sweep-bit-unguarded]（唯一阻断）：本票新增的「请求未选 expired_keys ⇒ 不扫过期 key」闸门没有任何判别力判据。按复审处方补两条 enforce 档判据：\n  i. enforce 档播种 1 个「过期但仍 active」的 key + 3 条候选，POST /usage/manual {mode:policy, targets:[detail_body,compressed_body,headers,records]} ⇒ 断言 key 仍 active 且 keys_cleaned == 0；\n  ii. 同环境正控：targets 取 policy 缺省（5 类含 expired_keys）⇒ 断言该 key 被禁用（keys_cleaned == 1）。\n  两条必须打在同一个 enforce 闸上（不是 shadow：shadow 天然不扫，无判别力）。补完后自己删 usage_cleanup_task.rs 里那一处消费点做一次变异，必须点名红——把这条自证写进报告。\nB2 [manual-preview-actor-mislabelled]：GET 预览把 actor_user_id 硬编码 None ⇒ 预览行 created_by 落成 system:unattributed；该请求的 principal 在 build_manual_usage_cleanup_preview_response 手里，预览路径不涉及冻结文件，本票内可修。\nB3 [row-atomic-predicate-duplicated]：「行内四类全选」有两份实现（usage_cleanup_manual.rs 的 targets_are_row_atomic() 与 system_routes.rs 内联重算）+ 两份拒绝文案。解析层直接调同一函数并复用同一常量。\nB5 [before-now-stale-branch-message]：system_routes.rs 的 before_now && (headers||records||expired_keys) 分支回的是误导文案（暗示 before_now + body-only 仍可用），与同函数 1029 行「before_now 一律 400」矛盾；删掉该分支。\n禁止：扩张票面（不做前端 #555、不做物理回收 #539）、改 #548 租约/游标/预览语义、放宽任何既有断言、改小台账凑绿、把 B1 写成 shadow 档判据。\n新增测试会改 test_ledger.env：按实测上调并附日志（同次单调）。证据落 /mnt/tmp/tmp/a554r3/gate/。收尾在 Aether#554 留 OneDev 评论。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 1, reviewRounds: 1, evidenceRoot: EV },
  lanes: [
    {
      key: "B0",
      ref: "Aether#554",
      cwd: LANE,
      gateCmds: [GATE1, GATE2],
      reviewCmds: REVIEW_CMDS,
      reviewChecks: ["B1 两条 enforce 档判据 + 判别力", "shadow 不算", "B2/B3/B5", "未扩张票面"],
      workerBriefExtra: BRIEF,
    },
  ],
};

export default defineScenario(
  leg({
    name: "a554-r3-converge",
    argsOverride: ARGS,
    results: [
      { when: { key: WORK }, return: { ok: true, output: "收敛轮完成。", runId: "run-554r3-w0", outputReference: EV + "/B0/reports/work-round-0.md" } },
      { when: { key: REVIEW }, return: { ok: true, output: pass(), runId: "run-554r3-r0", outputReference: EV + "/B0/reports/review-round-0.md" } },
    ],
    checks: {
      "converge-round-launches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([WORK, REVIEW], context);
      },
      "brief-carries-the-report-pointer-and-the-exact-prescription": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        for (const needle of ["Aether#554", LANE, GATE1, POINTER, "expired-keys-sweep-bit-unguarded", "keys_cleaned", "shadow", "before_now", "targets_are_row_atomic"]) {
          if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
        }
      },
      "the-round-budget-is-tightened-not-loosened": (context: CheckContext) => {
        const task = String((context.calls[0].params as Record<string, unknown>)["task"]);
        if (!task.includes("收敛轮")) assert.fail("the task must say this is a convergence round, not a retry");
      },
      "reviewer-gets-both-filter-domains-and-the-discriminating-power-clause": (context: CheckContext) => {
        const task = String((context.calls[1].params as Record<string, unknown>)["task"]);
        for (const entry of REVIEW_CMDS) {
          if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + JSON.stringify(entry.cmd));
        }
        if (!task.includes("判别力")) assert.fail("reviewer task must carry the discriminating-power clause");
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
