/**
 * R10 修复轮（runTag pgclean-w0-a536-r1）：与 clean-pass 同形，但 args 内联成**真正要派发的**
 * 那份（不同 runTag => 载体派生的 launch key 也不同）。钉住：
 *   1) 换 runTag 后仍然恰好两次 launch，没有"旧 key 残留"；
 *   2) 修复轮的任务里必须带着**宿主点名的 P2 处方编号**（W1/W2/W6/W7/W8），不许被压成"修一下 P2"；
 *   3) reviewer 的定向命令仍是宿主那两条（不因修复轮而放宽）。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  assertSequence,
  childOk,
  laneResult,
  r10Scenario,
  report,
  reviewerOutput,
  taskOfCall,
  workerOutput,
} from "./definition.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/governed-lane";
const RUN_TAG = "pgclean-w0-a536-r1";
const BRIEF =
  "修复轮处方（宿主点名，逐条修）：W1 迁移用例注释事实错误；W2 补独立锚防注册表漂移；" +
  "W6 0 用例空跑门禁不得冒充绿；W7 绊线补 \"usage\" 引号变体；W8 cutoff 抬高时 RESTRICT 不得静默消失。";
const R1_ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [
    {
      key: "W0",
      ref: "Aether#536",
      cwd: LANE,
      gateCmds: [
        "bash scripts/test.sh -- test -p aether-data-postgres --lib financial_protection",
        "bash scripts/test.sh -- test -p aether-data-postgres --lib usage::tests",
        "bash scripts/guards/file_size_budget_guard.sh --check",
      ],
      reviewCmds: [
        {
          cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib financial_protection -- --nocapture",
          timeout: 900,
        },
        {
          cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib usage::tests::mutation_tests_02 -- --nocapture",
          timeout: 900,
        },
      ],
      reviewChecks: ["W1..W8 处方逐条可核，且未重新引入 DELETE FROM usage"],
      workerBriefExtra: BRIEF,
    },
  ],
};

const WORKER = "work-W0-" + RUN_TAG;
const REVIEW = "review-W0-" + RUN_TAG;

export default defineScenario(
  r10Scenario({
    name: "clean-pass-r1",
    args: R1_ARGS,
    results: [childOk(WORKER, workerOutput(1)), childOk(REVIEW, reviewerOutput("PASS"))],
    checks: {
      "renamed-run-tag-still-launches-exactly-twice": (context) => {
        assertSequence([WORKER + "@1", REVIEW + "@1"], context);
      },
      "repair-brief-carries-every-prescription-id": (context) => {
        const task = taskOfCall(context, WORKER);
        for (const id of ["W1", "W2", "W6", "W7", "W8"]) {
          if (!task.includes(id)) assert.fail("the repair brief must name prescription " + id);
        }
        if (!task.includes("Aether#536")) assert.fail("the worker task must carry the ticket ref");
        if (!task.includes(LANE)) assert.fail("the worker task must carry its own worktree");
      },
      "reviewer-keeps-the-host-named-commands": (context) => {
        const task = taskOfCall(context, REVIEW);
        for (const entry of R1_ARGS.lanes[0].reviewCmds) {
          if (!task.includes(entry.cmd)) {
            assert.fail("the reviewer must keep the host-named command " + JSON.stringify(entry.cmd));
          }
        }
      },
      "lane-passes-without-burning-a-round": (context) => {
        const lane = laneResult(context, 0);
        if (lane["verdict"] !== "PASS") assert.fail("lane must end PASS");
        if (lane["rounds"] !== 0) assert.fail("a first-round PASS must not spend a repair round");
        if (report(context)["ok"] !== true) assert.fail("run must be ok");
      },
    },
  }),
);
