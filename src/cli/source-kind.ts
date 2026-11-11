/**
 * Which execution path an input path belongs to (delivery contract #45 section 4).
 *
 * `.scenario.json` / `.pack.json` are JSON v2 inputs and go through A1's byte
 * snapshot loader. Everything else is handed to the legacy module loader, which is
 * the one place that names an unsupported extension
 * ("scenario module must end in .ts, .js, .mjs") - so a `.yaml` path is still refused
 * by name and with exit 2, rather than falling through to a default.
 *
 * The legacy path is **not** retired here: the hard cutover (TS inputs rejected with
 * `scenario.unsupported-format`) belongs to C5/C6, not to this ticket.
 */
export const JSON_SCENARIO_SUFFIX = ".scenario.json";
export const JSON_PACK_SUFFIX = ".pack.json";

export type SourceKind = "json" | "legacy";

/** Extension dispatch; the JSON suffixes are checked first because `.mjs` ends with `.js`. */
export function sourceKindOf(path: string): SourceKind {
  const lower = path.toLowerCase();
  return lower.endsWith(JSON_SCENARIO_SUFFIX) || lower.endsWith(JSON_PACK_SUFFIX) ? "json" : "legacy";
}
