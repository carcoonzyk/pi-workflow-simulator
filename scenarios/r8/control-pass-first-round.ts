/**
 * R8 control: the same bounded target, but the first review passes.
 *
 * A loop that always spends its whole budget would still "terminate"; this control
 * pins the other half: a first-round PASS costs exactly one round and two launches.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R8_BOUNDED_ARGS, R8_CHECK_NAMES, R8_REVIEWS, passCostCheck, promptCheck, r8Definition } from "./definition.ts";

export default defineScenario(
  r8Definition({
    target: { path: "../r8/targets/bounded-review.js", sha256: "848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0" },
    args: R8_BOUNDED_ARGS,
    results: [
      { when: { key: "bounded-w1" }, return: { ok: true, output: "R8 round 1 delivery" } },
      { when: { key: "bounded-r1" }, return: { ok: true, output: R8_REVIEWS.pass } },
    ],
    checks: {
      [R8_CHECK_NAMES.prompt]: promptCheck,
      [R8_CHECK_NAMES.passCost]: passCostCheck,
    },
    expect: { verdict: "PASS" },
  }),
);
