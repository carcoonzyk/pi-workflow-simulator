/**
 * R7 control: two real verdict lines that disagree.
 *
 * A "take the first line" rule would read this as PASS; the counterfactual must
 * treat a disagreement as not-passed, so the check (`expectPass: false`) pins it.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R7_REVIEW_TEXTS, r7Definition } from "./definition.ts";

export default defineScenario(
  r7Definition({
    target: { path: "../fixtures/pipeline-lanes/fix/pipeline-lanes.js", sha256: "2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80" },
    reviewText: R7_REVIEW_TEXTS.conflicting,
    expectPass: false,
    expect: { verdict: "PASS" },
  }),
);
