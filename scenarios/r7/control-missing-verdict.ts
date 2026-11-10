/**
 * R7 control: no verdict line at all.
 *
 * This pins "no fallback to full-text matching": the prose mentions
 * `VERDICT: PASS` in the middle of a sentence, and a full-text scan would call
 * this a pass. The counterfactual must not.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R7_REVIEW_TEXTS, r7Definition } from "./definition.ts";

export default defineScenario(
  r7Definition({
    target: { path: "../fixtures/pipeline-lanes/fix/pipeline-lanes.js", sha256: "2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80" },
    reviewText: R7_REVIEW_TEXTS.missing,
    expectPass: false,
    expect: { verdict: "PASS" },
  }),
);
