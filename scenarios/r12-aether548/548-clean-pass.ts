/**
 * R12 - Aether#538-B（Aether#548）派发回放。自包含。
 *
 * 钉住：单 lane 两次 launch 顺序；worker task 必须带票号/自己的 worktree/自己的门禁命令/
 * 宿主钉死的测试模块名 `storage_task`/以及 ADR 的两条硬点（fence CAS、执行消费预览快照）；
 * reviewer task 必须带宿主两条定向命令与 C3 条款。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-548";
const RUN_TAG = "pgclean-w1b-a548-v1";
const WORKER = "work-W0-" + RUN_TAG;
const REVIEW = "review-W0-" + RUN_TAG;

const GATES = [
  "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_task",
  "bash scripts/guards/file_size_budget_guard.sh --check",
];
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_task -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/guards/file_size_budget_guard.sh --check", timeout: 300 },
];
const BRIEF =
  "先读 Aether#548 正文与 Host ADR（fence CAS 租约、状态/游标、预览快照、actor/target 审计、自动手动互斥）。" +
  "测试模块名钉死为 storage_task；复用 background_task_runs 承载运行事实，禁第二套引擎；" +
  "租约获取必须单语句 CAS + fence 单调，禁用整行 upsert 冒充；执行必须消费预览快照；" +
  "清理顺序必须消费 #549 的 CLEANUP_TIER_ORDER_SQL。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [
    {
      key: "W0",
      ref: "Aether#548",
      cwd: LANE,
      gateCmds: GATES,
      reviewCmds: REVIEW_CMDS,
      reviewChecks: [
        "租约是单语句 CAS + 单调 fence；未过期 owner 不得双持；被接管者的写入必须失败",
        "游标是 (created_at, id) 键集；重启续跑不重删不跳批；执行消费预览快照而非重算",
        "审计 actor 与 target 是两个显式字段；自动与手动互斥；顺序消费 CLEANUP_TIER_ORDER_SQL",
      ],
      workerBriefExtra: BRIEF,
    },
  ],
};

export default defineScenario({
  target: {
    path: AETHER + "/.pi/workflows/governed-lane.js",
    sha256: "d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d",
  },
  args: ARGS,
  results: [
    { when: { key: WORKER }, return: { ok: true, output: "Aether#548 施工完成。" } },
    { when: { key: REVIEW }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    "launch-order-is-worker-then-reviewer": (context: CheckContext) => {
      const actual = callSequence(context.calls);
      const expected = [WORKER + "@1", REVIEW + "@1"];
      if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
        assert.fail("launch order must be " + JSON.stringify(expected) + ", saw " + JSON.stringify(actual));
      }
    },
    "worker-brief-pins-module-name-and-adr-hard-points": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, WORKER));
      for (const needle of ["Aether#548", LANE, GATES[0], "storage_task", "fence", "预览快照", "CLEANUP_TIER_ORDER_SQL"]) {
        if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
      }
    },
    "reviewer-gets-host-commands-and-c3": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, REVIEW));
      for (const entry of REVIEW_CMDS) {
        if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + JSON.stringify(entry.cmd));
      }
      if (!task.includes("C3")) assert.fail("reviewer task must carry the no-full-gate clause");
    },
    "run-reports-a-green-lane": (context: CheckContext) => {
      const report = reportOf(context.result);
      if (report["ok"] !== true) assert.fail("run must be ok");
      const results = report["results"];
      if (!Array.isArray(results) || results.length !== 1) assert.fail("exactly one lane result expected");
      const lane = results[0] as Record<string, unknown>;
      if (lane["verdict"] !== "PASS") assert.fail("lane must end PASS");
      if (lane["rounds"] !== 0) assert.fail("a first-round PASS must not spend a repair round");
    },
  },
  expect: { verdict: "PASS" },
});
