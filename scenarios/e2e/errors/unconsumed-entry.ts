/**
 * E2E simulation-error leg (#23 item 3): the table describes `ghost` but the target
 * only launches `lane-a`, so a declared result is never consumed. The target
 * completes normally and the scenario's own check passes - and the verdict is still
 * SIMULATION_ERROR, because a runner census is not a scenario assertion.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { errorDefinition } from "./definition.ts";

export default defineScenario(
  errorDefinition(
    { path: "targets/single-launch.js", sha256: "235a22fc661b6cfbf8b757b98e1dc4782cbf551e95728bb99e50c7f5875cd66e" },
    "unconsumed-entry",
    { verdict: "SIMULATION_ERROR", failedChecks: [] },
  ),
);
