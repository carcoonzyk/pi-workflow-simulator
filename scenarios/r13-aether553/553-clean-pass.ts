/**
 * R13 - Aether#553（wayfinder 循环载体治理）派发回放。自包含。
 *
 * 宿主真正依赖的事实，一条一条钉住：
 *   1) 单 lane 只有两次 launch：worker → reviewer，顺序固定、零多余派发；
 *   2) worker task 必须带票号、自己的 worktree、四条自检门禁、以及"禁止改旧载体"的边界；
 *   3) reviewer task 必须带宿主两条定向命令（guard --self-check + harness）与 C3 条款；
 *   4) 派发参数不得携带 model（宿主红线：模型由 agent md 绑定）。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-553";
const RUN_TAG = "mapgov-a553-v1";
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
const BRIEF = [
  "先读 Aether#553 正文全文（L1..L12 条款）与 Aether#527 ADR 条款（C1..C6），再动手。",
  "本票只造工具：新增 .pi/workflows/wayfinder-loop.js + scripts/guards/map_loop_carrier_guard.sh + tests/orchestration/map_loop_carrier_test.mjs，并把 args 配方写进 .pi/workflows/aether-528-pgclean/553.args.json。",
  "禁止修改 .pi/workflows/governed-lane.js 与 scripts/guards/governed_lane_carrier_guard.sh（#527 锚点必须继续独立通过）。",
  "harness 必须用真载体 AsyncFunction 求值 + mock runs，断言 L1..L12，并含 >=4 组常驻变异负控，各自必须点名爆红。",
  "guard 的 --self-check 必须做配对负控：逐条删 REQUIRED 锚点 / 逐条注入 FORBIDDEN 旧文案 / 改成携带 model / 指向不存在载体 / 抽掉 node ⇒ 每种都要点名爆红或 fail-closed rc=2。",
  "新增守卫无稀缺 requires（node 本机有；缺 node 时 fail-closed rc=2，不 SKIP），所以不进 skippable.txt。",
  "重签 gate_report_expectations.env：先实测 run_all --list 步数，再把 EXPECTED_GUARD_STEPS 与 PASS 各 +1，并在文件里写清本轮实测推导（禁改写历史累加块）。",
].join("\n");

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
      reviewChecks: [
        "L1 声明行判据：散文提及/否定句/fenced block 内的 VERDICT|CONTRADICTION 均不触发路由；只有行首声明生效",
        "L2 稳定身份：缺陷身份=id:slug，同 id 换 slug 不算同一缺陷（不 STALLED），同 slug 连续两轮才 STALLED；判定顺序 PASS→STALLED→CAPPED",
        "L3 路径单源：报告路径由唯一函数派生并作为 output 绑定下发；返回值携带 outputReference；修复轮拿到文件指针；缺报告是独立原因",
        "L4 屏障：子代理失败 throw 与 {ok:false} 两种形状都归一为命名状态（WORKER_FAILED/REVIEW_FAILED/...），无死分支、无裸失败收场",
        "L5 task 形状：所有派发经单一 dispatch()，task 非空字符串；数组必须 join；违规零派发",
        "L7 oracle：仅 CONTRADICTION: yes 触发、每 lane 至多一次、裁决逐字进下一轮写者 payload；STOP=>ORACLE_STOPPED",
        "未改 .pi/workflows/governed-lane.js（sha256 仍 d3359824…）；任何派发不含 model；planOnly 零派发",
        "新增守卫已按实测重签 gate_report_expectations.env（禁先改常量），且 map_loop_carrier_guard 在 run_all --list 可见",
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
    { when: { key: WORKER }, return: { ok: true, output: "Aether#553 施工完成：载体 + guard + harness + 重签。" } },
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
    "worker-brief-carries-ticket-lane-gates-and-boundary": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, WORKER));
      for (const needle of ["Aether#553", LANE, GATES[0], GATES[2], "governed-lane.js", "map_loop_carrier_guard.sh", "L1..L12"]) {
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
    "no-dispatch-carries-a-model-key": (context: CheckContext) => {
      for (const call of context.calls) {
        const params = call.params as Record<string, unknown>;
        if (Object.prototype.hasOwnProperty.call(params, "model")) {
          assert.fail("dispatch " + call.key + " must not carry a model key");
        }
      }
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
