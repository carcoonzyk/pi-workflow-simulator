/**
 * E2E expectation negative control (#23 item 4, exit code 1; design #7 section 4).
 *
 * Same target, table and checks as `ok-false`, but the scenario predicts a
 * VIOLATION the run does not produce. The verdict stays PASS and the *expectation*
 * is unmatched, which is the only way to observe the exit-code-1 row: a mismatch
 * must never be reported as a violation, only as a failed prediction.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { outcomeDefinition } from "./definition.ts";

export default defineScenario(
  outcomeDefinition(
    { path: "targets/ok-false.js", sha256: "5f11779f87709d78873e707ccaaf555a4a931d699ade4214f7f701ef3fdde11b" },
    "ok-false",
    { verdict: "VIOLATION", failedChecks: [] },
  ),
);
