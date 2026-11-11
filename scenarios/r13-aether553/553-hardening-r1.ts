/**
 * R13-R1 - Aether#553 定向加固轮（P2 收敛 + 残余风险 #1/#4）派发回放。自包含。
 *
 * 与 553-clean-pass.ts 的差别只在 args（runTag/brief/复审项）。钉住：同 lane 复跑、
 * 加固项必须逐条出现在 worker 与 reviewer 的任务书里，且派发不带 model。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-553";
const RUN_TAG = "mapgov-a553-r1";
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
const BRIEF = "先读 Aether#553 正文（L1..L12）、你上一轮提交 e069a32e9 的全部实现、以及 reviewer PASS 报告里的 7 条 P2 与 4 条残余风险（/absolute/project/.pi/agent/sessions/--home-carcoonzyk--/subagent-artifacts/outputs/5ec64113-7daf-4a74-b47d-87bca1f6d035/review-G0-mapgov-a553-v1.md）。\n本轮只做定向加固，禁扩张票面：\n  R1 报告路径判据 tolerant 化（残余风险#1）：reportMissing 必须接受 path.resolve 归一后的等价路径（多重斜杠/尾斜杠/./ 段）与 artifactPaths 命中；同时 validate 阶段拒绝相对 evidenceRoot（output 绑定必须绝对路径）。补一条世界：outputReference 返回归一化路径时仍 PASS。\n  R2 mockRuns 未注册 key 改 fail-closed（残余风险#4）：未注册 ⇒ {ok:false,error:'UNREGISTERED'}，禁静默 PASS；补齐所有世界注册，断言无世界因未注册而假绿。\n  R3 补常驻变异负控 NC9/NC10（P2-5）：NC9 = 把 normalizeResult 对 r.ok===false 改成 throw（期望 L4 点名红）；NC10 = 删掉 resumeFallback 计数（期望 L8 点名红）。MIN_HARNESS_NCS 8→10；先实测 --self-check 的 ✅ 行数再重签 scripts/guards/selfcheck_manifest.txt。\n  R4 P2-2：map_loop_carrier_guard.sh 的 --check 分支 mktemp scratch 泄漏 —— 加 trap 或末尾 rm -f，跑完 /mnt/tmp 不得新增 a553-harness.* 残留。\n  R5 P2-6：载体 RULES 第 5 条的「新文件 <500 行」补注 `.pi/workflows/*.js` 属编排载体实例域（见 file_size_scanner.EXCLUDED_DIRS）。\n  R6 P2-4：L7 注释改为「每 lane 至多一次（结构上限；不做签名级重来）」，不改语义（不得放宽为按签名可重复升级）。\n禁止：改 governed-lane.js / governed_lane_carrier_guard.sh；放松任何既有断言；把 NC 计数下调；新增 model 键。\n重跑受影响全部门禁 + 两遍全量 test（第二遍 Compiling=0）+ run_all，把证据落 /mnt/tmp/tmp/a553/gate-harden/（不复用旧证据也不删除旧证据）。把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/553-r1.args.json。";
const HARDENING = ["R1", "R2", "R3", "R4", "R5", "R6", "NC9", "NC10", "UNREGISTERED", "artifactPaths"];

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
      reviewChecks: ["R1", "R2", "R3", "R4", "R5", "R6"],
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
    { when: { key: WORKER }, return: { ok: true, output: "加固轮完成。" } },
    { when: { key: REVIEW }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    "hardening-round-launches-worker-then-reviewer": (context: CheckContext) => {
      const actual = callSequence(context.calls);
      const expected = [WORKER + "@1", REVIEW + "@1"];
      if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
        assert.fail("launch order must be " + JSON.stringify(expected) + ", saw " + JSON.stringify(actual));
      }
    },
    "worker-brief-names-every-hardening-item": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, WORKER));
      for (const needle of ["Aether#553", LANE, GATES[2], "553-r1.args.json", ...HARDENING]) {
        if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
      }
    },
    "reviewer-gets-host-commands-and-review-checks": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, REVIEW));
      for (const entry of REVIEW_CMDS) {
        if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + JSON.stringify(entry.cmd));
      }
      for (const needle of ["R1", "R3", "R4"]) {
        if (!task.includes(needle)) assert.fail("reviewer task must carry special check " + JSON.stringify(needle));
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
