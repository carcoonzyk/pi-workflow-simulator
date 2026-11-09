/**
 * E2E outcome leg (#23 item 1): a scenario control step ends the run through the
 * kernel's timeout path and the scenario still expects PASS. The launch stays
 * pending; the pending fact is asserted rather than assumed.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { outcomeDefinition } from "./definition.ts";

export default defineScenario(
  outcomeDefinition(
    { path: "targets/timeout.js", sha256: "0b38a86f47567180c0aa81b534150f24919bd2c615d6b0fb4124cc15f02b67e7" },
    "timeout",
    { verdict: "PASS", failedChecks: [] },
  ),
);
