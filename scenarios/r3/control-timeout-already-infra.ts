/**
 * R3 positive control (corpus section 4, R3 row: "对照腿 = `timed out`"):
 * the **defect** target, the same table shape, and the class `INFRA_RE` already
 * covers (B-2: `475-r2` reported `Subagent timed out after 3600000ms` and was
 * re-dispatched automatically).
 *
 * Why it matters: without it, the defect leg's red could be explained by a broken
 * injection channel or a broken resume path. With it, the defect target is shown to
 * handle an *already-classified* fault correctly - so the only thing left to explain
 * the red is the missing truncation signature.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R3_TIMEOUT_ERROR, r3Definition } from "./definition.ts";

export default defineScenario(
  r3Definition({
    target: {
      path: "../fixtures/parallel-chains/defect/parallel-chains.js",
      sha256: "e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3",
    },
    fault: R3_TIMEOUT_ERROR,
    continuation: "infra",
    expect: { verdict: "PASS" },
  }),
);
