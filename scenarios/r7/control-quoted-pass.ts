/**
 * R7 control: a real `VERDICT: FAIL` whose body quotes a `VERDICT: PASS`.
 *
 * This is the leg that stops the cheap "fix" of deleting the FAIL check: a rule
 * that only looks for a PASS anywhere would pass this review, and the check
 * (`expectPass: false`) would red. The counterfactual must keep it failing.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R7_REVIEW_TEXTS, r7Definition } from "./definition.ts";

export default defineScenario(
  r7Definition({
    target: { path: "../fixtures/pipeline-lanes/fix/pipeline-lanes.js", sha256: "2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80" },
    reviewText: R7_REVIEW_TEXTS.failWithQuotedPass,
    expectPass: false,
    expect: { verdict: "PASS" },
  }),
);
