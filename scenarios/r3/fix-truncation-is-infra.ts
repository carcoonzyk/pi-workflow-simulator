/**
 * R3 fix leg: the frozen defect bytes plus the documented `INFRA_RE` extension
 * (`../fixtures/truncation/patches.ts`). The truncation now reaches `isInfra()`,
 * so `lane()` re-dispatches the same round against the interrupted run instead of
 * spending a business round.
 *
 * Expected verdict PASS: every check, including the budget one, is satisfiable.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R3_TRUNCATION_ERROR, r3Definition } from "./definition.ts";

export default defineScenario(
  r3Definition({
    target: {
      path: "../fixtures/truncation/fix/parallel-chains.js",
      sha256: "b277e08eb5f2f9b5d9303319301fa5e9bd5b6adc6b758b6d61c15ad1bdcb1708",
    },
    fault: R3_TRUNCATION_ERROR,
    continuation: "infra",
    expect: { verdict: "PASS" },
  }),
);
