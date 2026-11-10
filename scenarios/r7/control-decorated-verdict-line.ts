/**
 * R7 contract case: a **decorated** but real verdict line.
 *
 * "The verdict is the first standalone `VERDICT:` line" says nothing about
 * decoration, so the contract has to say it: Markdown at the line head (`##`) and
 * after the colon (`**PASS**`) is still the verdict. Without this leg the tolerance
 * lived only in the counterfactual's comment - the reviewer of #28 proved it by
 * deleting both decoration classes and watching every leg stay green.
 *
 * It must PASS: the body's `VERDICT: FAIL` is a quotation, and the decoration does
 * not change which line is the verdict.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R7_REVIEW_TEXTS, r7Definition } from "./definition.ts";

export default defineScenario(
  r7Definition({
    target: { path: "../fixtures/pipeline-lanes/fix/pipeline-lanes.js", sha256: "2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80" },
    reviewText: R7_REVIEW_TEXTS.decoratedPass,
    expectPass: true,
    expect: { verdict: "PASS" },
  }),
);
