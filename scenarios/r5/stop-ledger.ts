/**
 * R5 capability leg: one lane completed, the next is in flight, and an operator
 * `stop` ends the run. The completed result, the pending launch and the partial
 * shape must all survive, and the target's ledger must be in the continuation.
 * Expected verdict PASS - an aborted run is not a violation by itself.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { r5Definition } from "./definition.ts";

export default defineScenario(
  r5Definition(
    {
      path: "targets/interrupt-ledger.js",
      sha256: "f5a86299673b7af15d9edfdba46a9a0f3fbb8cea390bcc21189b4f3bfa16cdcf",
    },
    "stop",
    { verdict: "PASS", failedChecks: [] },
  ),
);
