/**
 * R8 fix leg: the authored bounded counterpart (`targets/bounded-review.js`).
 *
 * Sustained FAIL stops at the cap of three, returns `ROUNDS_EXHAUSTED` (never a
 * pass), and keeps every round's review. Not a verbatim replay of the original
 * script: the original has no cap to freeze, so the mechanism is authored and the
 * ledger entry says so.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R8_BOUNDED_ARGS, R8_CHECK_NAMES, R8_REVIEWS, capCheck, evidenceCheck, promptCheck, r8Definition } from "./definition.ts";

export default defineScenario(
  r8Definition({
    target: { path: "../r8/targets/bounded-review.js", sha256: "848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0" },
    args: R8_BOUNDED_ARGS,
    results: [
      { when: { key: "bounded-w1" }, return: { ok: true, output: "R8 round 1 delivery" } },
      { when: { key: "bounded-r1" }, return: { ok: true, output: R8_REVIEWS.fail } },
      { when: { key: "bounded-w2" }, return: { ok: true, output: "R8 round 2 delivery" } },
      { when: { key: "bounded-r2" }, return: { ok: true, output: R8_REVIEWS.fail } },
      { when: { key: "bounded-w3" }, return: { ok: true, output: "R8 round 3 delivery" } },
      { when: { key: "bounded-r3" }, return: { ok: true, output: R8_REVIEWS.fail } },
    ],
    checks: {
      [R8_CHECK_NAMES.prompt]: promptCheck,
      [R8_CHECK_NAMES.cap]: capCheck,
      [R8_CHECK_NAMES.evidence]: evidenceCheck,
    },
    expect: { verdict: "PASS" },
  }),
);
