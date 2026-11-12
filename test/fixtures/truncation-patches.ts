/**
 * The R3 fix leg, expressed as the exact byte edit that turns the frozen
 * `parallel-chains` defect target into the fix target.
 *
 * Why an authored counterfactual: `subagent-workflows` never fixed this one.
 * Incident ticket `subagent-workflows#20` is still **Open**, and the corpus
 * (section 2.7) re-verified on 2026-11-09 that `INFRA_RE` is still the 13-item
 * closed set whose only truncation-adjacent text is `clip()`'s …[truncated]
 * notice. There is therefore no fixed historical artefact to copy, and inventing
 * one would be the same lie as forging a baseline.
 *
 * So the diff itself is the artefact: this function is the single executable
 * source of the fix, and `test/scenario/catalog-patch-derivation.test.ts` applies it
 * to the published defect bytes and asserts the result is byte-identical to
 * `scenarios/catalog/infra-fault-budget/targets/parallel-chains-fix-truncation.js`.
 * A hand edit on either side makes that guard red.
 *
 * The chosen signatures are the ticket's own §1 list ("至少覆盖"):
 * `truncated`, `no finish event`, `response was truncated` (subsumed by
 * `truncated` but kept verbatim so the fix matches the ticket), the truncated
 * stream shape, and a word-bounded `incomplete`. Nothing else changes: the
 * retry ceiling (`tries < 2`) and `PASS_RE` are outside this incident's boundary.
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

/** The frozen defect line, verbatim (13 environment signatures, no truncation family). */
const DEFECT_INFRA_LINE =
  "const INFRA_RE = /aborted|provider returned error|stall|timed?\\s*out|timeout|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed|overloaded|rate limit|\\b429\\b|\\b50[234]\\b/i;";

/**
 * R3 - "an upstream truncation is an environment failure, not a ticket failure".
 *
 * Incident B-1 / `subagent-workflows#20` (run `a40febef`): `440-r2` and
 * `440-r3` both died with `Upstream response was truncated before completion
 * (no finish event)`, produced zero output, and were recorded as substantive
 * review FAILs - burning a ticket's `maxReview:3` while the code side was
 * green (`targets=502 passed=3186 failed=0`). `isInfra()` is the *only* gate
 * that says "this was not the ticket"; missing one signature silently converts
 * an infrastructure fault into a quality verdict and spends a finite budget.
 *
 * The fix extends the vocabulary only. The already-covered classes keep
 * behaving exactly as before, which is what the timeout control leg proves.
 */
export function applyR3Fix(source: string): string {
  return replaceExactlyOnce(
    source,
    DEFECT_INFRA_LINE,
    [
      "// R3: 截断族签名（subagent-workflows#20 §1）——上游 provider 截断是环境故障，不是「票没做对」。",
      "const INFRA_RE = /aborted|provider returned error|stall|timed?\\s*out|timeout|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed|overloaded|rate limit|\\b429\\b|\\b50[234]\\b|truncated|no finish event|response was truncated|stream (?:closed|ended) (?:early|unexpectedly)|\\bincomplete\\b/i;",
    ].join("\n"),
  );
}
