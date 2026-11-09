/**
 * Control leg for #23 item 3: a repeated key is a *kernel* refusal, not a table defect.
 *
 * The table describes one launch. The target asks for the same key a second time with
 * different params, and the vendored kernel refuses it before any second launch, so the
 * simulator never sees a second occurrence and reports no `duplicate-match` fault. That
 * is why `duplicate-match` is proven at the engine seam
 * (`test/e2e/simulation-errors.test.ts`) instead of through a report: a script cannot
 * reach it, and inventing a second launch to make the report exist would be fake
 * evidence.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../../src/preflight/index.ts";
import type { CheckContext } from "../../../src/contracts/scenario.ts";
import { isRecord } from "../../../src/contracts/primitives.ts";
import { ERROR_TARGET_OUTPUT } from "./definition.ts";

export default defineScenario({
  target: { path: "targets/repeat-launch.js", sha256: "fd48b2e7439f7c9fab0579344cce5ee4774cd188d2167d241b2a021ea156dc43" },
  args: { ticket: 23 },
  results: [{ when: { key: "lane-a" }, return: { ok: true, output: ERROR_TARGET_OUTPUT } }],
  checks: {
    "the-kernel-refused-the-repeat-before-any-second-launch": ({ calls, result }: CheckContext) => {
      assert.equal(calls.length, 1, "the result table was consulted once; no second actual launch exists");
      const value = result.value;
      assert.ok(isRecord(value), `the target returned no record, saw ${typeof value}`);
      assert.equal(value["first"], ERROR_TARGET_OUTPUT);
      assert.match(String(value["second"]), /Duplicate workflow key 'lane-a' used with incompatible launch params/u);
    },
  },
  expect: { verdict: "PASS", failedChecks: [] },
});
