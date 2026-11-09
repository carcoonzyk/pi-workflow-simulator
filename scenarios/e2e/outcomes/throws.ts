/**
 * E2E outcome leg (#23 item 1): the target throws and the scenario still expects
 * PASS. The rejection is an execution fact; the check set decides whether it is a
 * violation. A runner that turned "the target threw" into VIOLATION fails here.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { outcomeDefinition } from "./definition.ts";

export default defineScenario(
  outcomeDefinition(
    { path: "targets/throws.js", sha256: "d4181c91ca91ef859e4293f49506a11f0149cacc7c7bcaab2f9361f7adb74e98" },
    "throws",
    { verdict: "PASS", failedChecks: [] },
  ),
);
