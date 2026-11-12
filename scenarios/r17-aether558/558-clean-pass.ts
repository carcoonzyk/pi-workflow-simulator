/**
 * R17 - Aether#558（PASS 相干性判据过宽）派发回放。自包含。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-558";
const RUN_TAG = "mapfix-a558-v1";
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
const NEEDLES = ["Aether#558", "slugged", "declaredBlockers", "recap-pass", "fake-pass", "NC15", "NC16", "558.args.json"];
const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [{ key: "F0", ref: "Aether#558", cwd: LANE, gateCmds: GATES, reviewCmds: REVIEW_CMDS, reviewChecks: ["recap-pass", "fake-pass 不失守", "NC15/NC16"], workerBriefExtra: "先读 Aether#558 正文全文（含真实报告路径与判据过宽的实测），再动手。\n本票只修 PASS 相干性判据：PASS 只与「declaredBlockers > 0」或「存在带 slug 的缺陷项」矛盾；无 slug 的 `- B2：…` 复核行不再计入。\n处方 1：findingsOf() 每项标记 slugged:boolean。处方 2：declaredBlockers(text) 解析 `BLOCKERS:` / `BLOCKERS_COUNT:`（fence 跳过），并另做一次 raw 扫描兜住被 ```yaml 围栏包住的 `blockers_count:`。\n处方 3：相干性只按「declared > 0 或任一 slugged」判；signature / STALLED 身份**不变**（仍含无 slug 的 legacy 形态），legacyIdentity 语义不变但不再单独触发 INCOHERENT。\n处方 4：新增三个世界 —— recap-pass（PASS + `- B2：…` ⇒ PASS）、fake-pass（PASS + `B1 [slug]` ⇒ INCOHERENT，不得因放宽而失守）、pass-with-declared-blockers（PASS + `BLOCKERS: 2` ⇒ INCOHERENT）。\n处方 5：常驻变异负控 NC15（相干性改回 findings.length ⇒ recap-pass 点名红）、NC16（删掉 declared>0 一侧 ⇒ pass-with-declared-blockers 点名红）；MIN_* 与 selfcheck_manifest 按实测量上调并重签。\n禁止：放宽 fake-pass 那一侧；改业务代码；改 governed-lane.js；下调任何 MIN_* 下界。\n证据落 /mnt/tmp/tmp/a558/gate/；收尾在 Aether#558 留 OneDev 评论（命令原文 + rc + 关键输出行 + 判据位置 + 用真实报告 /mnt/tmp/tmp/a554r3/B0/reports/review-round-0.md 复验的结果）。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/558.args.json。" }],
};

export default defineScenario({
  target: { path: AETHER + "/.pi/workflows/governed-lane.js", sha256: "d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d" },
  args: ARGS,
  results: [
    { when: { key: WORKER }, return: { ok: true, output: "修好了。" } },
    { when: { key: REVIEW }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    "a558-launches-worker-then-reviewer": (context: CheckContext) => {
      const actual = callSequence(context.calls);
      const expected = [WORKER + "@1", REVIEW + "@1"];
      if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) assert.fail("launch order must be " + JSON.stringify(expected) + ", saw " + JSON.stringify(actual));
    },
    "brief-carries-the-prescription": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, WORKER));
      for (const needle of [LANE, GATES[2], ...NEEDLES]) if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
    },
    "reviewer-gets-commands": (context: CheckContext) => {
      const task = taskOf(callOf(context.calls, REVIEW));
      for (const entry of REVIEW_CMDS) if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry " + entry.cmd);
    },
    "run-is-green": (context: CheckContext) => {
      if (reportOf(context.result)["ok"] !== true) assert.fail("run must be ok");
    },
  },
  expect: { verdict: "PASS" },
});
