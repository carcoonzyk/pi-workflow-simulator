/**
 * R15 #33 第二例：宿主会在返回串尾部追加 `Output saved to: …`。
 * 判据必须只看行首声明，尾巴不影响 PASS/FAIL 解析。
 */
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { defineScenario } from "../../src/preflight/index.ts";
import { leg, pass, review, reviewKey, statusOf, workerOk, workKey } from "./definition.ts";

const TRAILER = "\n\nOutput saved to: /absolute/project/.pi/agent/sessions/out/abc.md (1.2 KB, 40 lines). Read this file if needed.";

export default defineScenario(
  leg({
    name: "harness-trailer",
    results: [workerOk(0), review(0, pass() + TRAILER)],
    checks: {
      "verdict-survives-the-host-trailer": (context: CheckContext) => {
        const keys = context.calls.map((call) => call.key);
        assert.deepEqual(keys, [workKey(0), reviewKey(0)]);
        if (statusOf(context) !== "PASS") assert.fail("the host trailer must not disturb the declaration parse, saw " + statusOf(context));
      },
    },
  }),
);
