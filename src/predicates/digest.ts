/**
 * Canonical serialization and the registry digest (#39 Resolution section 1).
 *
 * The digest identifies the *assertion implementation* the way `scenarioSha256`
 * identifies the rule bytes (#42): two runs with the same digest were judged by
 * the same predicate versions, the same params schemas and the same shared
 * helpers. It is therefore computed over
 *
 * - every predicate's `ID@version` (sorted, so registration order is irrelevant),
 * - each predicate's params schema, canonically rendered, and
 * - each predicate's implementation source plus the source of every shared
 *   helper it may call (`implementation-sources.ts`), whitespace-normalized.
 *
 * No regular expression and no filesystem read is involved: `source` comes from
 * the loaded function itself, so a template-literal or generated module cannot
 * change behaviour behind the digest's back.
 */
import { createHash } from "node:crypto";

const WHITESPACE = new Set([" ", "\t", "\n", "\r", "\f", "\v"]);

function trimLine(line: string): string {
  let start = 0;
  let end = line.length;
  while (start < end && WHITESPACE.has(line[start] as string)) start += 1;
  while (end > start && WHITESPACE.has(line[end - 1] as string)) end -= 1;
  return line.slice(start, end);
}

/**
 * Indentation- and blank-line-insensitive source text.
 *
 * Only leading/trailing whitespace per line is dropped, so a change *inside* a
 * literal (a message, a path prefix) still moves the digest, while a reformat of
 * the same implementation does not.
 */
export function compactSource(source: string): string {
  return source
    .split("\n")
    .map(trimLine)
    .filter((line) => line !== "")
    .join("\n");
}

/** JSON with object keys sorted, so two equal schemas serialize identically. */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return "null";
}

/** One predicate's contribution to the digest. */
export interface RegistryDigestEntry {
  /** Bare predicate name, e.g. `launch.count`; the version is separate. */
  readonly id: string;
  readonly version: number;
  readonly schema: unknown;
  /** Implementation sources: the evaluator, its refiner, and the shared helpers. */
  readonly implementation: readonly string[];
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * 64-hex digest over the registry contents.
 *
 * Sorting happens on the rendered row, not on the input array, so a registry
 * assembled in a different order hashes identically; changing a schema, an
 * implementation or an `ID@version` changes it.
 */
export function computeRegistryDigest(entries: readonly RegistryDigestEntry[]): string {
  const rows = entries
    .map(
      (entry) =>
        `${entry.id}@${entry.version}\n${canonicalJson(entry.schema)}\n${entry.implementation.map(compactSource).join("\n")}`,
    )
    .sort();
  return sha256Hex(rows.join("\u0000"));
}
