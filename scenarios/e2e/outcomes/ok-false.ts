/**
 * E2E outcome leg (#23 item 1): the target returns `{ ok: false }` and the scenario
 * still expects PASS. A runner that mapped "the target said failure" onto VIOLATION
 * would fail this leg - that mapping is exactly what design #4 section 4 forbids.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { outcomeDefinition } from "./definition.ts";

export default defineScenario(
  outcomeDefinition(
    { path: "targets/ok-false.js", sha256: "5f11779f87709d78873e707ccaaf555a4a931d699ade4214f7f701ef3fdde11b" },
    "ok-false",
    { verdict: "PASS", failedChecks: [] },
  ),
);
