/**
 * Code-unit text ordering shared by catalog reports and agent digests.
 *
 * `localeCompare` is deliberately not used anywhere in this lane: the agentsDigest
 * must be identical across machines, and ICU collation is environment data, not
 * agent-definition data. Code-unit order is boring, total and reproducible.
 */
export function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
