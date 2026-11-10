/**
 * R7 defect leg: the frozen, unmodified `dist/pipeline-lanes.js` from
 * `subagent-workflows` `d2ad4a0` (see `../fixtures/pipeline-lanes/SOURCE.md`).
 *
 * The reviewer's own verdict line is PASS and its body quotes `VERDICT: FAIL`
 * inside a recommendation - exactly the #42 report. Expected verdict VIOLATION,
 * failing *only* on `verdict-line-outranks-quoted-mentions`.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R7_CHECK_NAMES, R7_REVIEW_TEXTS, r7Definition } from "./definition.ts";

export default defineScenario(
  r7Definition({
    target: { path: "../fixtures/pipeline-lanes/defect/pipeline-lanes.js", sha256: "5fdf83ea258f8e7ae8567da137bf2145178c05ed7405c7a47062ddb04d7a7f46" },
    reviewText: R7_REVIEW_TEXTS.passWithQuotedFail,
    expectPass: true,
    expect: { verdict: "VIOLATION", failedChecks: [R7_CHECK_NAMES.verdictLine] },
  }),
);
