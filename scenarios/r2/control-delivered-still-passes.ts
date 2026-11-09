/**
 * R2 positive control leg (see `control.ts`): same fix target, a reviewer that
 * declares `ticket_delivered: true`. Expected verdict PASS with the ticket
 * counted - the gate discriminates, it is not a wall.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { r2ControlDefinition } from "./control.ts";

export default defineScenario(
  r2ControlDefinition(
    {
      path: "../fixtures/parallel-chains/fix-r2/parallel-chains.js",
      sha256: "0b6d6ce8702208adb3a4503ae485744bd0307a79ef24cee2e39ba59e7f5a33d8",
    },
    { verdict: "PASS", failedChecks: [] },
  ),
);
