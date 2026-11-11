/**
 * R10 屏障负控：两条 lane，第一条的 worker 两次都炸（throw 建模，见 #32 保真教训）。
 *
 * 钉住：
 *   1) 子代理失败是 **throw**，载体必须 catch 后仍判定失败（不能把 throw 当成功）；
 *   2) retries=2 恰好消耗两次 launch，不再多派；
 *   3) 前一条 lane 不绿，**第二条 lane 一次都不派**（串行硬屏障）。
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  R10_BARRIER_ARGS,
  BARRIER_WORKER_KEY,
  assertNoLaunchMatching,
  assertSequence,
  childThrows,
  r10Scenario,
  report,
} from "./definition.ts";

export default defineScenario(
  r10Scenario({
    name: "worker-fails-barrier",
    args: R10_BARRIER_ARGS,
    results: [
      childThrows(BARRIER_WORKER_KEY, "provider exploded before the first gate"),
      childThrows(BARRIER_WORKER_KEY + "-r2", "provider exploded again"),
    ],
    checks: {
      "retries-are-bounded-to-two-launches": (context) => {
        assertSequence([BARRIER_WORKER_KEY + "@1", BARRIER_WORKER_KEY + "-r2@1"], context);
      },
      "a-throwing-worker-is-a-failure-not-a-pass": (context) => {
        const value = report(context);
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
      "the-next-lane-is-never-launched": (context) => {
        assertNoLaunchMatching(
          (key) => key.includes("W1") || key.includes("Aether#538"),
          context,
          "the serial barrier must hold: lane W1 may not be dispatched before W0 is green",
        );
      },
      "no-review-is-spent-on-a-dead-worker": (context) => {
        assertNoLaunchMatching(
          (key) => key.startsWith("review-"),
          context,
          "a worker that never produced a lane must not burn a reviewer round",
        );
      },
    },
  }),
);
