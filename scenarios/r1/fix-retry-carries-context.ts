/**
 * R1 fix leg: the authored one-hunk counterfactual over the same frozen bytes
 * (`applyR1Fix` in `../fixtures/parallel-chains/patches.ts`).
 *
 * `subagent-workflows` never fixed C-1, so this is *not* a copied historical
 * version - it is the "carries the current output and turns green" leg design #6
 * section 3 asks for, and the guard test proves its bytes are exactly
 * `applyR1Fix(defect)`. Same args, same table, same checks as the defect leg;
 * that is what makes the green meaningful.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { r1Definition } from "./definition.ts";

export default defineScenario(
  r1Definition(
    {
      path: "../fixtures/parallel-chains/fix-r1/parallel-chains.js",
      sha256: "22694ca7d5c9aa03b078417c08e1d9be2fcbf2b913d0ba126c50c67eb7bda624",
    },
    { verdict: "PASS", failedChecks: [] },
  ),
);
