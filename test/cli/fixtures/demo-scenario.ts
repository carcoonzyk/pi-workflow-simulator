import assert from "node:assert";
import type { CheckContext, ScenarioDefinition } from "../../../src/contracts/scenario.ts";

/**
 * Demo scenario for the B2 delivery fixtures (pi-workflow-simulator#20).
 *
 * It is a real scenario module - default export, relative target, digest bound to
 * the bytes on disk - because the CLI and the Codemode tool must be proven against
 * the same shape a user writes, not against an injected object.
 *
 * The expectation matches, so this run is exit code 0.
 */
const scenario: ScenarioDefinition = {
  target: { path: "demo-target.js", sha256: "b3298449fb3ac5befc63b8341cc7d4018a0ce17aaabdf8a10272ac3a4a387bec" },
  args: { ticket: 104 },
  results: [
    { when: { key: "104-w1", occurrence: 1 }, return: { ok: true, output: "WORKER_DELIVERY" } },
    { when: { key: "104-r1", occurrence: 1 }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    "public-result": (context: CheckContext) => {
      const value = context.result.value as { worker?: unknown; review?: unknown } | undefined;
      assert.equal(value?.worker, "WORKER_DELIVERY");
      assert.equal(value?.review, "VERDICT: PASS");
    },
    "launch-order": (context: CheckContext) => {
      assert.deepEqual(context.calls.map((call) => `${call.key}@${call.occurrence}`), ["104-w1@1", "104-r1@1"]);
    },
  },
  expect: { verdict: "PASS", failedChecks: [] },
};

export default scenario;
