/**
 * R5 capability leg, timeout mechanism: the same target and table, ended through
 * the kernel's own timeout failure shape instead of an AbortSignal. Expected
 * verdict PASS with no failed check - the ending mechanism is a runner fact, not a
 * violation.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { r5Definition } from "./definition.ts";

export default defineScenario(
  r5Definition(
    {
      path: "targets/interrupt-ledger.js",
      sha256: "f5a86299673b7af15d9edfdba46a9a0f3fbb8cea390bcc21189b4f3bfa16cdcf",
    },
    "timeout",
    { verdict: "PASS", failedChecks: [] },
  ),
);
