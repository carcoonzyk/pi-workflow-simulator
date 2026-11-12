/**
 * The two fix legs, expressed as the exact byte edits that turn the frozen
 * defect target into the fix target.
 *
 * Why this file exists at all: `subagent-workflows` never fixed C-1
 * (`reviewerTask(t, round && null)`) or A-2 (`isPass` has no delivery gate) -
 * both are still alive at `dist/parallel-chains.js` today (incident corpus
 * section 2.7). So the fix leg cannot be a copied historical version; it is an
 * *authored counterfactual*, and the only honest way to ship one is to make the
 * diff itself the single executable fact:
 *
 * - these functions are the one source of the patch, and
 * - `test/scenario/catalog-patch-derivation.test.ts` applies them to the published
 *   defect bytes and asserts the result is byte-identical to the published fixes
 *   (`scenarios/catalog/retry-context-continuity/targets/parallel-chains-fix-r1.js`
 *   and `.../delivery-declaration-gate/targets/parallel-chains-fix-r2.js`).
 *
 * A hand-edited fix file therefore cannot drift from the diff a reader is told
 * to expect: editing either side makes the guard red. `SOURCE.md` quotes the
 * same hunks in prose for a reader without a diff tool.
 */
import assert from "node:assert/strict";

/** Replaces one exact anchor; a missing or ambiguous anchor is a broken patch, never a no-op. */
function replaceExactlyOnce(source: string, anchor: string, replacement: string): string {
  const first = source.indexOf(anchor);
  assert.notStrictEqual(first, -1, `patch anchor is missing from the frozen target: ${JSON.stringify(anchor.slice(0, 60))}`);
  assert.strictEqual(
    source.indexOf(anchor, first + 1),
    -1,
    `patch anchor is not unique in the frozen target: ${JSON.stringify(anchor.slice(0, 60))}`,
  );
  return source.slice(0, first) + replacement + source.slice(first + anchor.length);
}

/**
 * R1 - "a retry must carry the current worker output".
 *
 * Incident C-1 / subagent-workflows#21: `reviewSpec` drops the worker result on
 * the floor (`reviewerTask(t, round && null)`), so `reviewerTask`'s own
 * `clip(w && w.output, 5000)` always receives `null` and every reviewer round -
 * first or retry - sees an empty "worker 上轮交付" section. The fix threads the
 * worker result through the one call site that has it.
 */
export function applyR1Fix(source: string): string {
  const spec = replaceExactlyOnce(
    source,
    [
      "const reviewSpec = (t, round, tries) => ({",
    ].join("\n"),
    "const reviewSpec = (t, round, tries, w) => ({",
  );
  const task = replaceExactlyOnce(
    spec,
    "  task: reviewerTask(t, round && null),",
    "  task: reviewerTask(t, w),",
  );
  return replaceExactlyOnce(
    task,
    "  return one(reviewSpec(t, round, k)).then((r) => {",
    "  return one(reviewSpec(t, round, k, w)).then((r) => {",
  );
}

/**
 * R2 - "an undelivered ticket is never counted as passed".
 *
 * Incident A-2 / subagent-workflows#22 (run `a40febef`): `isPass` accepted
 * `VERDICT: PASS` alone, so a reviewer that declared `ticket_delivered: false`
 * was recorded `stage: "pass"` and counted in `summary.passed`. The fix reads
 * the delivery declaration as a second, machine-checkable input (design #6
 * section 5: a scenario-provided structured declaration - the workflow may act
 * on it, the simulation does not turn it into a real Git fact) and makes an
 * undelivered ticket terminal at `stage: "undelivered"`.
 *
 * Terminal on purpose: an undelivered ticket is a delivery failure, not a
 * review-round transgression, so it must not silently burn `maxReview` rounds.
 */
export function applyR2Fix(source: string): string {
  const gate = replaceExactlyOnce(
    source,
    "const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output));",
    [
      "// R2: PASS is a text declaration; delivery is a separate machine declaration.",
      "const DELIVERY_RE = /ticket_delivered\\s*[:：]\\s*(?:\\*\\*|__|`)?\\s*(true|false)/i;",
      "const deliveryClaim = (t) => {",
      "  const m = DELIVERY_RE.exec(String(t || \"\"));",
      "  return m ? m[1].toLowerCase() === \"true\" : null;",
      "};",
      "const undelivered = (r) => Boolean(r && r.ok && deliveryClaim(r.output) === false);",
      "const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output) && !undelivered(r));",
    ].join("\n"),
  );
  return replaceExactlyOnce(
    gate,
    '    if (isPass(r)) return { ticket: t.ref, ok: true, stage: "pass", rounds: round };',
    [
      '    if (isPass(r)) return { ticket: t.ref, ok: true, stage: "pass", rounds: round };',
      '    if (undelivered(r)) return { ticket: t.ref, ok: false, stage: "undelivered", rounds: round, review: clip(r && r.output, 2500) };',
    ].join("\n"),
  );
}
