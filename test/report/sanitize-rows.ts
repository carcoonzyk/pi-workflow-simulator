/**
 * Test-side reader for the sanitize V2 "removed fields" table (pi-workflow-simulator#95).
 *
 * The product writes the table (`renderRemovedFieldsV2`) and its read-back only pins the
 * heading; the *rows* were parsed by an exported helper that nothing in src/ called. Rather
 * than keep a production export whose only consumer is the suite, the parser lives here:
 * the assertions still read the real bytes the product wrote, and a format change makes the
 * row list empty, which every caller asserts against.
 */
const ROW_PATTERN = /^\| \d+ \| `([^`]+)` \| `([a-z-]+)` \|/u;

export function readRemovedFieldRows(markdown: string): readonly { readonly path: string; readonly policy: string }[] {
  const rows: { path: string; policy: string }[] = [];
  for (const line of markdown.split("\n")) {
    const match = ROW_PATTERN.exec(line);
    const [, path, policy] = match ?? [];
    if (path !== undefined && policy !== undefined) rows.push({ path, policy });
  }
  return rows;
}
