/**
 * R16 - Aether#557（载体 reviewChecks 静默丢弃）派发回放。自包含。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-557";
const RUN_TAG = "mapfix-a557-v1";
const WORKER = "work-F0-" + RUN_TAG;
const REVIEW = "review-F0-" + RUN_TAG;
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
const NEEDLES = ["Aether#557", "reviewChecks", "NC13", "selfcheck_manifest", "governed-lane.js", "本票专项必查"];
const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [{ key: "F0", ref: "Aether#557", cwd: LANE, gateCmds: GATES, reviewCmds: REVIEW_CMDS, reviewChecks: ["渲染整节", "形状校验", "NC13"], workerBriefExtra: "先读 Aether#557 正文全文（含红跑报告路径与代码位置），再动手。\n本票只修一件事：载体把宿主任命的 reviewChecks 静默丢弃了。禁止顺手改业务代码或改 governed-lane.js。\n处方 1：reviewerTask() 增一节『## 本票专项必查（逐条给证据；编号 S<n>）』，把 lane.checks 逐条原文渲染（与旧载体 governed-lane 同形）。\n处方 2：形状校验前置 —— reviewChecks 非数组、或含空串/非字符串条目 ⇒ validate 阶段硬失败（与 reviewCmds 同规矩），禁静默丢弃、禁静默 String() 化。\n处方 3：守卫新增静态锚点（该节标题 + 逐条渲染调用点）；harness 新增断言：每个 reviewChecks 条目必须逐字出现在 reviewer 任务书里；双向：非法形状 ⇒ validate 失败且零派发。\n处方 4：新增常驻变异负控 NC13（删掉该节渲染 ⇒ 对应断言点名红）；MIN_HARNESS_NCS 与 MIN_STATIC_ANCHORS、MIN_HARNESS_SCENARIOS 按实测上调；先实测 --self-check ✅ 行数再重签 selfcheck_manifest.txt。\n处方 5：把 r14 的 a554-r3-converge 场景从红转绿作为**外部证据**（仓内无需引用该文件，但你的改动必须让它转绿；我会在合流后复跑）。\n禁止：放松任何既有断言；下调任何 MIN_* 下界；改小台账凑绿。\n证据落 /mnt/tmp/tmp/a557/gate/；收尾在 Aether#557 留 OneDev 评论（命令原文 + rc + 关键输出行 + 判据位置 + 残余风险）。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/557.args.json（含 runTag，供后续复现）。" }],
};

export default defineScenario({
  target: { path: AETHER + "/.pi/workflows/governed-lane.js", sha256: "d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d" },
  args: ARGS,
  results: [
    { when: { key: WORKER }, return: { ok: true, output: "修好了。" } },
    { when: { key: REVIEW }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    "a557-launches-worker-then-reviewer": (context: CheckContext) => {
      const actual = callSequence(context.calls);
      const expected = [WORKER + "@1", REVIEW + "@1"];
      if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
        assert.fail("launch order must be " + JSON.stringify(expected) + ", saw " + JSON.stringify(actual));
      }
    },
    "brief-names-the-defect-and-the-prescription": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, WORKER));
      for (const needle of [LANE, GATES[2], "557.args.json", ...NEEDLES]) {
        if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
      }
    },
    "reviewer-gets-commands-and-checks": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, REVIEW));
      for (const entry of REVIEW_CMDS) if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + entry.cmd);
      for (const needle of ["C3"]) if (!task.includes(needle)) assert.fail("reviewer task must carry " + needle);
    },
    "no-dispatch-carries-a-model-key": (context: CheckContext) => {
      for (const call of context.calls) {
        if (Object.prototype.hasOwnProperty.call(call.params as Record<string, unknown>, "model")) assert.fail("dispatch " + call.key + " must not carry a model key");
      }
    },
    "run-is-green": (context: CheckContext) => {
      const report = reportOf(context.result);
      if (report["ok"] !== true) assert.fail("run must be ok");
    },
  },
  expect: { verdict: "PASS" },
});
