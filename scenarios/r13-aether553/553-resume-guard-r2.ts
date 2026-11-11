/**
 * R13-R2 - Aether#553 修复轮：resume 与 agent 互斥（模拟器首跑抓到的真机必挂缺陷）。
 * 自包含；args 与 /mnt/tmp/a553-r2.args.json 一致。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-553";
const RUN_TAG = "mapgov-a553-r2";
const WORKER = "work-G0-" + RUN_TAG;
const REVIEW = "review-G0-" + RUN_TAG;

const GATES = [
  "node tests/orchestration/map_loop_carrier_test.mjs",
  "bash scripts/guards/map_loop_carrier_guard.sh --check",
  "bash scripts/guards/map_loop_carrier_guard.sh --self-check",
  "bash scripts/guards/file_size_budget_guard.sh --check",
];
const REVIEW_CMDS = [
  { cmd: "bash scripts/guards/map_loop_carrier_guard.sh --self-check", timeout: 300 },
  { cmd: "node tests/orchestration/map_loop_carrier_test.mjs", timeout: 300 },
];
const NEEDLES = ["R7", "R8", "R9", "NC11", "resume", "agent", "互斥"];

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [
    {
      key: "G0",
      ref: "Aether#553",
      cwd: LANE,
      gateCmds: GATES,
      reviewCmds: REVIEW_CMDS,
      reviewChecks: ["R7 resume/agent 互斥", "R8 mock 契约校验", "R9 NC11"],
      workerBriefExtra: "先读 Aether#553 最新评论（反转铁证：`runs.run resume and agent are mutually exclusive`）与 docs/tool-reference.md「Retained children」。\n本轮只做一条：L8 修复轮的派发契约。\n  R7 dispatch()：resumeId 存在时**不得**携带 agent（resume 单独成立，revived child 保留 stored agent/model/tools）；无 resume 时才带 agent。\n  R8 harness：mock runs 必须按真机契约校验「resume 与 agent 互斥」，并在 L8 断言里覆盖；任何含 resume 的派发若同时含 agent ⇒ 点名红。\n  R9 新增常驻变异负控 NC11：把 agent 重新塞回 resume 分支 ⇒ 上述断言必须点名爆红。MIN_HARNESS_NCS → 11，先实测 --self-check 行数再重签 selfcheck_manifest.txt。\n禁止：放松任何既有断言；改 governed-lane.js；新增 model 键；把 resume 路径改成「永远新派」（那会丢掉 L8 的上下文保留语义）。\n重跑该守卫 --check / --self-check + harness + 两遍全量 test（第二遍 Compiling=0）+ run_all，证据落 /mnt/tmp/tmp/a553/gate-r2/；把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/553-r2.args.json。",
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
    { when: { key: WORKER }, return: { ok: true, output: "修复完成。" } },
    { when: { key: REVIEW }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    "r2-round-launches-worker-then-reviewer": (context: CheckContext) => {
      const actual = callSequence(context.calls);
      const expected = [WORKER + "@1", REVIEW + "@1"];
      if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
        assert.fail("launch order must be " + JSON.stringify(expected) + ", saw " + JSON.stringify(actual));
      }
    },
    "brief-names-the-exclusivity-defect-and-the-negative-control": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, WORKER));
      for (const needle of ["Aether#553", LANE, GATES[2], "553-r2.args.json", ...NEEDLES]) {
        if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
      }
    },
    "reviewer-gets-commands-and-the-three-fix-items": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, REVIEW));
      for (const entry of REVIEW_CMDS) {
        if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + JSON.stringify(entry.cmd));
      }
      for (const needle of ["R7", "R8", "R9"]) {
        if (!task.includes(needle)) assert.fail("reviewer task must carry special check " + needle);
      }
    },
    "no-dispatch-carries-a-model-key": (context: CheckContext) => {
      for (const call of context.calls) {
        if (Object.prototype.hasOwnProperty.call(call.params as Record<string, unknown>, "model")) {
          assert.fail("dispatch " + call.key + " must not carry a model key");
        }
      }
    },
    "run-reports-a-green-lane": (context: CheckContext) => {
      const report = reportOf(context.result);
      if (report["ok"] !== true) assert.fail("run must be ok");
      const lane = (report["results"] as Record<string, unknown>[])[0];
      if (lane["verdict"] !== "PASS") assert.fail("lane must end PASS");
    },
  },
  expect: { verdict: "PASS" },
});
