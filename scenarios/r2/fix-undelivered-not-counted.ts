/**
 * R2 fix leg: the authored two-hunk counterfactual over the same frozen bytes
 * (`applyR2Fix` in `../fixtures/parallel-chains/patches.ts`).
 *
 * The fix reads the delivery declaration the reviewer already printed, refuses
 * to call that ticket a pass, and records it as `stage: "undelivered"` without
 * burning review rounds. Same args, same table, same checks as the defect leg:
 * the green is a property of the gate, not of a friendlier scenario.
 *
 * The public result of this leg is `ok: false` and `summary.passed === 0` - and
 * the *simulation* verdict is PASS, because the workflow did the right thing
 * (design #6 section 2: the target's own `ok` never decides a verdict).
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { r2Definition } from "./definition.ts";

export default defineScenario(
  r2Definition(
    {
      path: "../fixtures/parallel-chains/fix-r2/parallel-chains.js",
      sha256: "0b6d6ce8702208adb3a4503ae485744bd0307a79ef24cee2e39ba59e7f5a33d8",
    },
    { verdict: "PASS", failedChecks: [] },
  ),
);
