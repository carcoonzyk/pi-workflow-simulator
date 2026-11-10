/**
 * The authored R7 counterfactual (pi-workflow-simulator#28 / subagent-workflows#42).
 *
 * The frozen `defect/pipeline-lanes.js` is the committed artefact at
 * `subagent-workflows` `d2ad4a0`: it decides a lane by scanning the whole review
 * text (`PASS_RE.test(text) && !FAIL_RE.test(text)`), so a reviewer that quotes
 * someone else's `VERDICT: FAIL` inside a PASS review is judged failed. #42's
 * suggested fix is "read the verdict line, not the text"; this patch is that fix,
 * in the two anchors below and nowhere else.
 *
 * It is a **counterfactual**, not upstream history: #42 is still open, and the
 * ledger marks this leg's kind as `fix`. The test asserts the patched result is
 * byte-identical to `fix/pipeline-lanes.js`, so the prose here cannot drift from
 * the artefact the scenario actually runs.
 */

/** The two anchors, quoted so a stale copy fails loudly instead of patching the wrong line. */
export const VERDICT_ANCHORS = {
  /** The prelude that defines the full-text regexes; the helper goes right after it. */
  prelude: "const FAIL_RE = /VERDICT\\s*[:：]\\s*(?:\\*\\*|__|`)?\\s*FAIL/i;\n",
  /** The one decision site: the lane's pass/fail. */
  decision: "			const passed = PASS_RE.test(text) && !FAIL_RE.test(text);\n",
} as const;

/**
 * The replacement helper. Deliberately small and dependency-free (the artefact is
 * a self-contained script):
 *
 * - the verdict is the first **standalone** `VERDICT: PASS|FAIL` line (Markdown
 *   decorations allowed at line start, as the carrier's own regex already allowed);
 * - a second verdict line that disagrees is a conflict -> not a pass;
 * - no verdict line at all is missing -> not a pass (no fallback to full text);
 * - a mention in the middle of a sentence never matches, because the pattern is
 *   line-anchored.
 */
export const VERDICT_LINE_HELPER = [
  "/**",
  " * Authored counterfactual (pi-workflow-simulator#28 / subagent-workflows#42):",
  " * the verdict is the first standalone `VERDICT:` line, never a mention in prose.",
  " * Two disagreeing verdict lines are a conflict and no line at all is missing;",
  " * both fail closed. Upstream still ships the full-text scan (#42 open).",
  " */",
  "function verdictLineOf(text) {",
  "	const found = [];",
  "	const lines = String(text == null ? \"\" : text).split(/\\r?\\n/);",
  "	for (let i = 0; i < lines.length; i += 1) {",
  "		const m = /^[\\s#>*_`-]*VERDICT\\s*[:：]\\s*(?:\\*\\*|__|`)?\\s*(PASS|FAIL)\\b/i.exec(lines[i]);",
  "		if (m) found.push(m[1].toUpperCase());",
  "	}",
  "	if (found.length === 0) return \"MISSING\";",
  "	for (let i = 1; i < found.length; i += 1) if (found[i] !== found[0]) return \"CONFLICT\";",
  "	return found[0];",
  "}",
].join("\n") + "\n";

/** Applies the counterfactual; refuses loudly if either anchor is not exactly once. */
export function applyVerdictLineFix(script: string): string {
  const counts = {
    prelude: script.split(VERDICT_ANCHORS.prelude).length - 1,
    decision: script.split(VERDICT_ANCHORS.decision).length - 1,
  };
  if (counts.prelude !== 1 || counts.decision !== 1) {
    throw new Error(
      "the frozen pipeline-lanes artefact no longer carries the two R7 anchors exactly once (prelude " +
        String(counts.prelude) + ", decision " + String(counts.decision) + "): the counterfactual must be re-derived, not patched blindly",
    );
  }
  return script
    .replace(VERDICT_ANCHORS.prelude, VERDICT_ANCHORS.prelude + VERDICT_LINE_HELPER)
    .replace(VERDICT_ANCHORS.decision, '			const passed = verdictLineOf(text) === "PASS";\n');
}
