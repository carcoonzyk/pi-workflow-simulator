/**
 * R13 屏障负控：Aether#553 的 worker 两次都炸（throw 建模，#32 保真教训）。
 *
 * 钉住：子代理失败是 throw，载体必须 catch 后仍判定失败；retries=2 恰好两次 launch；
 * 死 worker 不消耗 reviewer 轮；不会出现 PASS。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { callSequence, reportOf } from "../shared/evidence.ts";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
const LANE = "/mnt/tmp/lanes/aether-553";
const RUN_TAG = "mapgov-a553-v1";
const WORKER = "work-G0-" + RUN_TAG;

const ARGS = {
  runTag: RUN_TAG,
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [
    {
      key: "G0",
      ref: "Aether#553",
      cwd: LANE,
      gateCmds: ["node tests/orchestration/map_loop_carrier_test.mjs"],
      reviewCmds: [{ cmd: "bash scripts/guards/map_loop_carrier_guard.sh --self-check", timeout: 300 }],
      reviewChecks: ["L1..L12"],
      workerBriefExtra: "先读 Aether#553 正文全文（L1..L12 条款）。",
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
    { when: { key: WORKER }, throw: { name: "WorkflowChildError", message: "provider exploded before the first gate" } },
    { when: { key: WORKER + "-r2" }, throw: { name: "WorkflowChildError", message: "provider exploded again" } },
  ],
  checks: {
    "retries-are-bounded-to-two-launches": (context: CheckContext) => {
      const actual = callSequence(context.calls);
      const expected = [WORKER + "@1", WORKER + "-r2@1"];
      if (actual.length !== expected.length || actual.some((k, i) => k !== expected[i])) {
        assert.fail("launch order must be " + JSON.stringify(expected) + ", saw " + JSON.stringify(actual));
      }
    },
    "a-throwing-worker-is-a-failure-not-a-pass": (context: CheckContext) => {
      const value = reportOf(context.result);
      if (value["ok"] !== false) assert.fail("a throwing worker must fail the run, saw ok=" + JSON.stringify(value["ok"]));
      const results = value["results"];
      if (!Array.isArray(results) || results.length !== 1) {
        assert.fail("only the first lane may complete, saw " + JSON.stringify(results));
      }
      const lane = results[0] as Record<string, unknown>;
      const stopped = lane["stoppedAt"] as Record<string, unknown> | null;
      if (stopped === null || stopped === undefined || stopped["stage"] !== "worker") {
        assert.fail("the lane must stop at the worker stage, saw " + JSON.stringify(stopped));
      }
      if (lane["verdict"] === "PASS") assert.fail("a stopped lane must never report PASS");
    },
    "no-review-is-spent-on-a-dead-worker": (context: CheckContext) => {
      const hit = context.calls.filter((call) => call.key.startsWith("review-"));
      if (hit.length > 0) {
        assert.fail("a worker that never produced a lane must not burn a reviewer round, saw " + JSON.stringify(hit.map((c) => c.key)));
      }
    },
  },
  expect: { verdict: "PASS" },
});
