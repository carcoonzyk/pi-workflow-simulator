/**
 * R14 正控：worker 一次过、reviewer 首轮 PASS。
 * 钉住：恰好两次派发（work→review）、零修复轮、零 oracle、所有派发形状合法。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, assertSequence, everyDispatchShape, laneOf, pass, review, statusOf, workerOk, workKey, reviewKey } from "./definition.ts";

export default defineScenario(
  leg({
    name: "clean-pass",
    results: [workerOk(0), review(0, pass())],
    checks: {
      "one-round-launches-worker-then-reviewer": (context: CheckContext) => {
        assertSequence([workKey(0), reviewKey(0)], context);
      },
      "lane-ends-pass-with-zero-repair-rounds": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane status must be PASS, saw " + statusOf(context));
        const lane = laneOf(context.result);
        if (lane["rounds"] !== 0) assert.fail("a first-round PASS must not spend a repair round, saw " + JSON.stringify(lane["rounds"]));
        if (lane["oracleUsed"] !== false) assert.fail("a clean pass must not pull an oracle");
      },
      "every-dispatch-is-well-shaped": (context: CheckContext) => {
        everyDispatchShape(context);
      },
    },
  }),
);
