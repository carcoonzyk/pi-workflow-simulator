/**
 * R15 正控：worker 一次过、reviewer 首轮 PASS。
 * 钉住：恰好两次派发（work→review）、零修复轮、零 oracle、每个派发形状合法。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { everyDispatchShape, leg, pass, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

export default defineScenario(
  leg({
    name: "clean-pass",
    results: [workerOk(0), review(0, pass())],
    checks: {
      "one-round-launches-worker-then-reviewer": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0)]);
      },
      "lane-ends-pass-with-zero-repair-rounds": (context: CheckContext) => {
        if (statusOf(context) !== "PASS") assert.fail("lane status must be PASS, saw " + statusOf(context));
        const report = context.result.value as Record<string, unknown>;
        const lane = (report["results"] as Record<string, unknown>[])[0];
        if (lane["rounds"] !== 0) assert.fail("a first-round PASS must not spend a repair round, saw " + JSON.stringify(lane["rounds"]));
        if (lane["oracleUsed"] !== false) assert.fail("a clean pass must not pull an oracle");
        if (report["ok"] !== true) assert.fail("a PASS lane must make the run ok=true");
      },
      "every-dispatch-is-well-shaped": (context: CheckContext) => {
        everyDispatchShape(context);
      },
    },
  }),
);
