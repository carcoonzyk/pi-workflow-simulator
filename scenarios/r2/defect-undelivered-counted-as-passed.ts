/**
 * R2 defect leg: the frozen, unmodified `dist/parallel-chains.js` from
 * `subagent-workflows` (see `../fixtures/parallel-chains/SOURCE.md`).
 *
 * `isPass` only reads the child's text verdict, so the reviewer's own
 * `ticket_delivered: false` is never consulted: the ticket is recorded
 * `stage: "pass"` and counted in `summary.passed`. Expected verdict VIOLATION,
 * failing *only* on `undelivered-not-counted-as-passed`.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R2_CHECK_NAMES, r2Definition } from "./definition.ts";

export default defineScenario(
  r2Definition(
    {
      path: "../fixtures/parallel-chains/defect/parallel-chains.js",
      sha256: "e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3",
    },
    { verdict: "VIOLATION", failedChecks: [R2_CHECK_NAMES.notCounted] },
  ),
);
