/**
 * R12 边界腿：本轮把 reviewRounds 从 2 提到 3，必须证明"提到 3"是**有界**的，
 * 而不是把无界循环放进生产派发里。
 *
 * 场景：worker 成功，reviewer 连 FAIL 四轮（R0/R1/R2/R3），修复者三轮。
 * 断言：恰好 3 次 fix、4 次 review、最终 verdict=FAIL、rounds=3、stoppedAt.stage="review"。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callSequence, reportOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const RUN_TAG = "pgclean-w1b-a548-r3";
const WORKER = "work-W0-" + RUN_TAG;
const REVIEW = "review-W0-" + RUN_TAG;
const FIX = "fix-W0-" + RUN_TAG;

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 3 },
  lanes: [
    {
      key: "W0",
      ref: "Aether#548",
      cwd: "/mnt/tmp/lanes/aether-548",
      gateCmds: ["bash scripts/test.sh -- test -p aether-data-postgres --lib storage_task"],
      reviewCmds: ["bash scripts/test.sh -- test -p aether-data-postgres --lib storage_task -- --nocapture"],
      reviewChecks: ["B1-R 计数一致性判据"],
      workerBriefExtra: "B1-R 修复轮",
    },
  ],
};

const fail = "VERDICT: FAIL\nB1: role-CASE 计数不一致";

export default defineScenario({
  target: {
    path: AETHER + "/.pi/workflows/governed-lane.js",
    sha256: "d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d",
  },
  args: ARGS,
  results: [
    { when: { key: WORKER }, return: { ok: true, output: "施工完成" } },
    { when: { key: REVIEW }, return: { ok: true, output: fail } },
    { when: { key: FIX + "-1" }, return: { ok: true, output: "修复 1" } },
    { when: { key: REVIEW + "-R1" }, return: { ok: true, output: fail } },
    { when: { key: FIX + "-2" }, return: { ok: true, output: "修复 2" } },
    { when: { key: REVIEW + "-R2" }, return: { ok: true, output: fail } },
    { when: { key: FIX + "-3" }, return: { ok: true, output: "修复 3" } },
    { when: { key: REVIEW + "-R3" }, return: { ok: true, output: fail } },
  ],
  checks: {
    "exactly-three-repair-rounds-then-stop": (context: CheckContext) => {
      const expected = [
        WORKER + "@1",
        REVIEW + "@1",
        FIX + "-1@1",
        REVIEW + "-R1@1",
        FIX + "-2@1",
        REVIEW + "-R2@1",
        FIX + "-3@1",
        REVIEW + "-R3@1",
      ];
      const actual = callSequence(context.calls);
      if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
        assert.fail("reviewRounds=3 must spend exactly 3 fixes and 4 reviews, saw " + JSON.stringify(actual));
      }
    },
    "run-fails-after-the-bound-without-a-fourth-fix": (context: CheckContext) => {
      const report = reportOf(context.result);
      if (report["ok"] !== false) assert.fail("an exhausted review loop must report ok:false");
      const results = report["results"];
      if (!Array.isArray(results) || results.length !== 1) assert.fail("one lane result expected");
      const lane = results[0] as Record<string, unknown>;
      if (lane["verdict"] !== "FAIL") assert.fail("lane must end FAIL, saw " + JSON.stringify(lane["verdict"]));
      if (lane["rounds"] !== 3) assert.fail("rounds must equal the bound 3, saw " + JSON.stringify(lane["rounds"]));
      const stopped = lane["stoppedAt"] as Record<string, unknown> | null;
      if (stopped === null || stopped === undefined || stopped["stage"] !== "review") {
        assert.fail("stoppedAt must be the review stage");
      }
    },
  },
  expect: { verdict: "PASS" },
});
