/**
 * R10 正控：单 lane，worker 一次成功、reviewer 首轮 PASS。
 *
 * 钉住的不是"跑完了"，而是宿主这次派发依赖的四件事实：
 *   1) 只发两次 launch，顺序固定，没有修复轮；
 *   2) lane 结果是 PASS 且 rounds=0（没有虚报轮次）；
 *   3) worker 的 task 真带着票号、自己的 cwd、自己的门禁命令（不是通用占位）；
 *   4) reviewer 的 task 真带着宿主 reviewCmds 渲染后的 timeout 包裹，且带 C3 禁重复全量门禁条款。
 * task 必须是非空字符串（pi-workflow-simulator#33 的派遣前形状契约）。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  LANE_536 as LANE,
  R10_ARGS,
  REVIEW_KEY,
  WORKER_KEY,
  assertSequence,
  childOk,
  laneResult,
  r10Scenario,
  report,
  reviewerOutput,
  taskOfCall,
  workerOutput,
} from "./definition.ts";

export default defineScenario(
  r10Scenario({
    name: "clean-pass",
    results: [
      childOk(WORKER_KEY, workerOutput(1)),
      childOk(REVIEW_KEY, reviewerOutput("PASS")),
    ],
    checks: {
      "exactly-one-worker-and-one-review-in-order": (context) => {
        assertSequence([WORKER_KEY + "@1", REVIEW_KEY + "@1"], context);
      },
      "lane-reports-pass-on-round-zero": (context) => {
        const lane = laneResult(context, 0);
        if (lane["ok"] !== true) assert.fail("lane must be ok, saw " + JSON.stringify(lane["ok"]));
        if (lane["verdict"] !== "PASS") assert.fail("lane must report PASS, saw " + JSON.stringify(lane["verdict"]));
        if (lane["rounds"] !== 0) assert.fail("a first-round PASS must not spend a repair round, saw rounds=" + JSON.stringify(lane["rounds"]));
        if (lane["stoppedAt"] !== null) assert.fail("a green lane must not record stoppedAt");
        if (lane["cwd"] !== LANE) assert.fail("lane must be pinned to its own worktree, saw " + JSON.stringify(lane["cwd"]));
      },
      "run-sums-one-completed-lane": (context) => {
        const value = report(context);
        if (value["ok"] !== true) assert.fail("run must be ok");
        if (value["laneCount"] !== 1) assert.fail("laneCount must be 1, saw " + JSON.stringify(value["laneCount"]));
        if (value["completed"] !== 1) assert.fail("completed must be 1, saw " + JSON.stringify(value["completed"]));
      },
      "worker-task-carries-ticket-cwd-and-its-own-gate": (context) => {
        const task = taskOfCall(context, WORKER_KEY);
        if (task.trim().length === 0) assert.fail("worker task must be a non-empty string");
        for (const needle of [
          "Aether#536",
          LANE,
          R10_ARGS.lanes[0].gateCmds[0],
          R10_ARGS.lanes[0].workerBriefExtra,
          "全量门禁唯一执行者",
        ]) {
          if (!task.includes(needle)) assert.fail("worker task must carry " + JSON.stringify(needle));
        }
      },
      "reviewer-task-carries-rendered-review-commands-and-c3": (context) => {
        const task = taskOfCall(context, REVIEW_KEY);
        if (task.trim().length === 0) assert.fail("reviewer task must be a non-empty string");
        for (const entry of R10_ARGS.lanes[0].reviewCmds) {
          if (!task.includes(entry.cmd)) assert.fail("reviewer task must carry the host-named command " + JSON.stringify(entry.cmd));
        }
        if (!task.includes("timeout 900 bash -lc")) assert.fail("reviewer commands must be rendered with their timeout wrapper");
        if (!task.includes("C3")) assert.fail("reviewer task must carry the no-full-gate clause (C3)");
        if (!task.includes("VERDICT: PASS")) assert.fail("reviewer task must state the verdict protocol");
      },
    },
  }),
);
