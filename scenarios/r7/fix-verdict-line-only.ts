/**
 * R7 fix leg: the authored counterfactual from `../fixtures/pipeline-lanes/patches.ts`
 * (read the verdict **line**, never the text). Same args, same review text, same
 * checks as the defect leg, so only the target's rule differs.
 *
 * This is a counterfactual, not upstream history: subagent-workflows#42 is still
 * open and the frozen defect is what production ships.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R7_REVIEW_TEXTS, r7Definition } from "./definition.ts";

export default defineScenario(
  r7Definition({
    target: { path: "../fixtures/pipeline-lanes/fix/pipeline-lanes.js", sha256: "2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80" },
    reviewText: R7_REVIEW_TEXTS.passWithQuotedFail,
    expectPass: true,
    expect: { verdict: "PASS" },
  }),
);
