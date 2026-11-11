/**
 * R11 - Aether#538-A（Aether#549）派发回放。自包含（不依赖共享 definition，避免模块缓存耦合）。
 *
 * 钉住三件宿主真正依赖的事实：
 *   1) 单 lane 只发两次 launch（worker → reviewer），顺序固定；
 *   2) worker task 必须带：票号、自己的 worktree、自己的门禁命令、以及**宿主钉死的测试模块名**
 *      （reviewer 用 --lib storage_policy 过滤，模块名一改 reviewer 就白跑）；
 *   3) reviewer task 必须带宿主两条定向命令 + C3 禁重复全量门禁条款。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-549";
const RUN_TAG = "pgclean-w1a-a549-v1";
const WORKER = "work-W0-" + RUN_TAG;
const REVIEW = "review-W0-" + RUN_TAG;

const GATES = [
  "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_policy",
  "bash scripts/guards/file_size_budget_guard.sh --check",
];
const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib storage_policy -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/guards/file_size_budget_guard.sh --check", timeout: 300 },
];
const BRIEF =
  "先读 Aether#549 正文与评论 9271（Host ADR 裁定 A/B/C/D）。测试模块名钉死为 storage_policy，" +
  "落 usage/tests/storage_policy_*.rs 并在 mod.rs 注册；解析结果必须携带每字段来源；" +
  "体积计量只算观测域逻辑字节，禁读 pg_total_relation_size；不做任务/租约/UI/分区。";

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [
    {
      key: "W0",
      ref: "Aether#549",
      cwd: LANE,
      gateCmds: GATES,
      reviewCmds: REVIEW_CMDS,
      reviewChecks: [
        "字段级继承：未配置字段取上一层，解析结果携带来源",
        "多 Key 不得放大用户级配额；组按 priority DESC, id ASC 定序",
        "体积计量是观测域逻辑字节，不是物理表尺寸；候选集走 usage(user_id, created_at, id)",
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
    { when: { key: WORKER }, return: { ok: true, output: "Aether#549 施工完成。门禁全绿。" } },
    { when: { key: REVIEW }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    "one-lane-launches-worker-then-reviewer": (context: CheckContext) => {
      const actual = callSequence(context.calls);
      const expected = [WORKER + "@1", REVIEW + "@1"];
      if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
        assert.fail("launch order must be " + JSON.stringify(expected) + ", saw " + JSON.stringify(actual));
      }
    },
    "worker-brief-pins-the-test-module-and-the-own-gate": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, WORKER));
      for (const needle of ["Aether#549", LANE, GATES[0], "storage_policy", "9271", "pg_total_relation_size"]) {
        if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
      }
    },
    "reviewer-gets-the-host-named-commands-and-c3": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, REVIEW));
      for (const entry of REVIEW_CMDS) {
        if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + JSON.stringify(entry.cmd));
      }
      if (!task.includes("C3")) assert.fail("reviewer task must carry the no-full-gate clause");
    },
    "run-reports-one-green-lane": (context: CheckContext) => {
      const report = reportOf(context.result);
      if (report["ok"] !== true) assert.fail("run must be ok");
      const results = report["results"];
      if (!Array.isArray(results) || results.length !== 1) assert.fail("exactly one lane result expected");
      const lane = results[0] as Record<string, unknown>;
      if (lane["verdict"] !== "PASS") assert.fail("lane must end PASS");
      if (lane["rounds"] !== 0) assert.fail("first-round PASS must not spend a repair round");
    },
  },
  expect: { verdict: "PASS" },
});
