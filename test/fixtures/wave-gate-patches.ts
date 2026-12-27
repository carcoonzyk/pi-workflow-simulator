/**
 * The R4 defect leg, expressed as the exact byte edit that restores the
 * historical pre-fix denominator in the frozen `wave-gate` target.
 *
 * Direction note: for R1/R2/R3 the defect is historical and the fix is authored;
 * here it is the other way round - `subagent-workflows` **did** fix this one
 * (`642ae69`, ADR-016, ticket #14) and `dist/wave-gate.js` at `d2ad4a0` is a real
 * historical fixed artefact, so that is the fix leg. The defect leg cannot be a
 * copied historical build, though: between `7414663` (introduced) and the fix
 * commit, 642ae69 bundled a second, unrelated change (the machine-readable
 * `deviation: "G2:PARTIAL_INTEGRATE_NOT_ABSORBED"` marker in the
 * `LANE_NOT_PASSED` branch). Shipping the whole `7414663` build as "the defect"
 * would make "only the denominator flips" unprovable, because ~110 lines of
 * unrelated behaviour would flip with it.
 *
 * So the defect leg is the **current bytes with the pre-fix block restored
 * verbatim**: the two lines below are byte-identical to
 * `git show 7414663:dist/wave-gate.js` lines 671-672 (recorded in SOURCE.md with
 * the blob digest). The patch is the executable fact and the test asserts
 * `applyR4Defect(fix) === defect`, so neither side can drift from the other, and
 * the delta is exactly this one block.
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
 * R4 - "the closing denominator is the lanes this wave actually ran".
 *
 * Incident D-1 / `subagent-workflows#7` -> `#14` (ADR-016, third-party
 * acceptance run): prep marks already-merged lanes `MERGED` and the flow skips
 * them, so they never enter `passed`; with `waveLanes.length` as the
 * denominator every partially-skipped wave looks unclosed, `break` fires, and
 * **every later wave is silently never run**. The single-wave branch only looked
 * at `gated`, so the two branches disagreed about the same fact.
 */
export function applyR4Defect(fixSource: string): string {
  return replaceExactlyOnce(
    fixSource,
    [
      "\t// 多波收口：只有「本波**真跑的**每条 lane 都过审」且「集成 + 审计双绿」才算 done。",
      "\t// 分母必须是 lanesToRun（= 本波 lane 减去 prep 打 `MERGED` 跳过的），不能是 waveLanes：",
      "\t// 被跳过的 lane 永不进 passed，用全量当分母会把「已合流」误判成「未收口」并 break，",
      "\t// 于是后续波次全不跑（#7 独立验收 G1 的最小复现）。单波分支只看 gated，这里补齐同口径。",
      "\tconst waveOk = gated && passed.length === lanesToRun.length;",
    ].join("\n"),
    [
      "\t// 多波收口：只有「本波每条 lane 都过审」且「集成 + 审计双绿」才算 done",
      "\tconst waveOk = gated && passed.length === waveLanes.length;",
    ].join("\n"),
  );
}
