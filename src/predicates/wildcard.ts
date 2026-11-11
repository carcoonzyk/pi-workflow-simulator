/**
 * Deterministic `*` glob matching for `launch.text` (#39 Q4/Q8).
 *
 * Only `*` is special, and it matches any run of characters - including
 * whitespace and newlines. Everything else is literal, so `.`, `+`, `(`, `[` and
 * `?` carry no meaning and no regular-expression engine is involved (no
 * lookaround, no backreference, no ReDoS surface).
 *
 * Matching is the classic two-phase glob scan: for a pattern of literal segments
 * separated by `*`, the leftmost occurrence of each interior segment is optimal,
 * so no backtracking (and no exponential path) exists.
 */

/** The literal segments of a pattern, in order; `*` separators are implied. */
export function wildcardSegments(pattern: string): readonly string[] {
  const segments: string[] = [];
  let current = "";
  for (const char of pattern) {
    if (char === "*") {
      segments.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  segments.push(current);
  return segments;
}

/**
 * True when `pattern` matches the whole of `text`.
 *
 * A pattern without `*` is a literal comparison; otherwise the first segment must
 * open the text, the last must close it, and every interior segment must be found
 * in order inside that window.
 */
export function matchesWildcard(text: string, pattern: string): boolean {
  const segments = wildcardSegments(pattern);
  const first = segments[0] as string;
  if (segments.length === 1) return text === first;
  if (!text.startsWith(first)) return false;
  const last = segments[segments.length - 1] as string;
  if (!text.endsWith(last)) return false;
  const endLimit = text.length - last.length;
  let cursor = first.length;
  if (endLimit < cursor) return false;
  for (let index = 1; index < segments.length - 1; index += 1) {
    const segment = segments[index] as string;
    if (segment === "") continue;
    const found = text.indexOf(segment, cursor);
    if (found === -1 || found + segment.length > endLimit) return false;
    cursor = found + segment.length;
  }
  return true;
}
