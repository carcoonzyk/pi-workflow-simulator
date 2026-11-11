/**
 * `catalogId` resolution (delivery contract #45 section 3).
 *
 * The index is **discovery only**. This module answers "which file does this
 * reference name?", and deliberately stops there: no digest is recomputed and no
 * document is trusted here, because the run that follows reads the real bytes and
 * cross-checks them through {@link verifyCatalogSnapshot}. Resolving a stale entry
 * therefore fails *closed* at the run, instead of quietly simulating old content
 * with a fresh-looking identity.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { isRecord } from "../contracts/primitives.ts";
import { SCENARIO_REFERENCE_PATTERN } from "../scenario/compile/reference.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import { parseCatalogIndex, resolveEntryPath } from "./document.ts";
import { catalogIndexPathFor } from "./paths.ts";
import type { CatalogIndexEntry, CatalogResolution } from "./types.ts";

const REFERENCE = new RegExp(SCENARIO_REFERENCE_PATTERN, "u");

export interface ResolveCatalogInput {
  readonly packageRoot: string;
  readonly catalogId: string;
}

function refuse(issues: readonly ValidationIssue[]): CatalogResolution {
  return { ok: false, issues };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One reference as the index knows it; the error lists what is actually published. */
function unknownReference(catalogId: string, index: { readonly scenarios: readonly CatalogIndexEntry[] }): ValidationIssue {
  const available = index.scenarios.map((entry) => entry.reference);
  const published = available.length === 0 ? "the index registers no scenario" : `available: ${[...available].sort().join(", ")}`;
  return validationIssue("invalid-value", `unknown catalogId "${catalogId}"; ${published}`, "/scenarios");
}

export function resolveCatalogReference(input: ResolveCatalogInput): CatalogResolution {
  if (!REFERENCE.test(input.catalogId)) {
    return refuse([
      validationIssue(
        "invalid-value",
        `catalogId "${input.catalogId}" must be <family>/<name> with kebab-case segments; the file selection is a separate "case" option`,
        "",
      ),
    ]);
  }

  const indexPath = catalogIndexPathFor(input.packageRoot);
  let text: string;
  try {
    text = readFileSync(indexPath, "utf8");
  } catch (error) {
    return refuse([validationIssue("unreadable-source", `the catalog index cannot be read at ${indexPath}: ${messageOf(error)}`, "")]);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return refuse([validationIssue("malformed-json", `the catalog index at ${indexPath} is not JSON: ${messageOf(error)}`, "")]);
  }
  const parsed = parseCatalogIndex(value, indexPath);
  if (!parsed.ok) return refuse(parsed.issues);

  const entry = parsed.index.scenarios.find((candidate) => candidate.reference === input.catalogId);
  if (entry === undefined) return refuse([unknownReference(input.catalogId, parsed.index)]);

  let path: string;
  try {
    path = resolveEntryPath(input.packageRoot, entry.path);
  } catch (error) {
    return refuse([validationIssue("invalid-path", messageOf(error), "/scenarios")]);
  }
  // Existence is a resolution fact, not a content fact: the digest is checked by
  // the run, against the bytes it actually read.
  if (!existsSync(path) || !statSync(path).isFile()) {
    return refuse([validationIssue("unreadable-source", `the catalog index names ${entry.path}, but no such file is published at ${path}`, "/scenarios")]);
  }
  return { ok: true, resolved: { indexPath, path, entry } };
}

/** True when a document is a catalog index at all (used by the read-back and by tests). */
export function looksLikeCatalogIndex(value: unknown): boolean {
  return isRecord(value) && typeof value["indexVersion"] === "number";
}
