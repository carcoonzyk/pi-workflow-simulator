/**
 * R1 defect leg: the frozen, unmodified `dist/parallel-chains.js` from
 * `subagent-workflows` (see `../fixtures/parallel-chains/SOURCE.md`).
 *
 * This is the reproduction the incident's target deserves: same bytes, same
 * args, same result table; the only thing the scenario adds is the observation.
 * Expected verdict VIOLATION, failing *only* on
 * `retry-carries-current-worker-output`.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R1_CHECK_NAMES, r1Definition } from "./definition.ts";

export default defineScenario(
  r1Definition(
    {
      path: "../fixtures/parallel-chains/defect/parallel-chains.js",
      sha256: "e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3",
    },
    { verdict: "VIOLATION", failedChecks: [R1_CHECK_NAMES.reviewerContext] },
  ),
);
