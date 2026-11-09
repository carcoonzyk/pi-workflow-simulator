/**
 * R3 defect leg: the frozen, unmodified `dist/parallel-chains.js` from
 * `subagent-workflows` (see `../fixtures/truncation/SOURCE.md`).
 *
 * Same bytes, same args, same injected fault as the fix leg; the only difference
 * is that the table describes the business round the defect actually spends.
 * Expected verdict VIOLATION, failing *only* on
 * `infra-failure-does-not-consume-a-business-round`.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R3_CHECK_NAMES, R3_TRUNCATION_ERROR, r3Definition } from "./definition.ts";

export default defineScenario(
  r3Definition({
    target: {
      path: "../fixtures/parallel-chains/defect/parallel-chains.js",
      sha256: "e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3",
    },
    fault: R3_TRUNCATION_ERROR,
    continuation: "business",
    expect: { verdict: "VIOLATION", failedChecks: [R3_CHECK_NAMES.budget] },
  }),
);
