/**
 * R8 defect leg: the frozen `dist/parallel-chains.js` from `subagent-workflows`
 * `d2ad4a0` - the real artefact, with the reviewer prompt production ships.
 *
 * Its `reviewerTask()` says what a reviewer should do in prose and carries none of
 * the four executable elements, so the check reds on the prompt the carrier really
 * handed the child. The two structural checks stay green: this leg is about the
 * missing budget, not about a broken record shape.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R8_ARGS, R8_CHECK_NAMES, R8_REVIEWS, carrierRecordCheck, carrierRoundCheck, promptCheck, r8Definition } from "./definition.ts";

export default defineScenario(
  r8Definition({
    target: { path: "../fixtures/parallel-chains/defect/parallel-chains.js", sha256: "e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3" },
    args: R8_ARGS,
    results: [
      { when: { key: "1-w1" }, return: { ok: true, output: "R8_WORKER_DELIVERY: 施工完成，改动已提交。" } },
      { when: { key: "1-r1" }, return: { ok: true, output: R8_REVIEWS.fail } },
    ],
    checks: {
      [R8_CHECK_NAMES.prompt]: promptCheck,
      [R8_CHECK_NAMES.carrierRound]: carrierRoundCheck,
      [R8_CHECK_NAMES.carrierRecord]: carrierRecordCheck,
    },
    expect: { verdict: "VIOLATION", failedChecks: [R8_CHECK_NAMES.prompt] },
  }),
);
