/**
 * E2E simulation-error leg (#23 item 3): the target launches `ghost`, which the
 * result table never describes. The runner refuses the launch and reports
 * `unknown-call`; the verdict is SIMULATION_ERROR, never VIOLATION.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { errorDefinition } from "./definition.ts";

export default defineScenario(
  errorDefinition(
    { path: "targets/unknown-call.js", sha256: "6cd3d302b29a225f4a1741866e56aaf80e6d143fae82c1dc4d0e5f74b7fafffc" },
    "unknown-call",
    { verdict: "SIMULATION_ERROR", failedChecks: [] },
  ),
);
