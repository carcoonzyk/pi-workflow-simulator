/**
 * E2E simulation-error leg (#23 item 3): the result table declares `lane-a@1` twice.
 * The table is refused before the kernel runs - no launch, no checks, no verdict by
 * assertion. A scenario-data shape defect must not be reported as a VIOLATION.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { errorDefinition } from "./definition.ts";

export default defineScenario(
  errorDefinition(
    { path: "targets/single-launch.js", sha256: "235a22fc661b6cfbf8b757b98e1dc4782cbf551e95728bb99e50c7f5875cd66e" },
    "duplicate-entry",
    { verdict: "SIMULATION_ERROR", failedChecks: [] },
  ),
);
