/**
 * `catalogId` resolution (map #37 / contract #43 section 2; contract #45 section 3).
 *
 * A `catalogId` may embed its case: `<family>/<carrier>--<case>` addresses one Carrier
 * Case of a pack, and contract #43 forbids selecting a second case on top of one the
 * reference already names. The selection itself is **A3's rule**, not this module's:
 * `selectScenarioCase` owns "embedded + explicit = duplicate", "a single scenario has
 * no case" and "a pack needs exactly one case", and calling it here is what makes the
 * integration path reach those refusals instead of re-implementing them.
 *
 * The index is **discovery only**. This module answers "which file, and which case?",
 * and deliberately stops there: no digest is recomputed and no document is trusted
 * here, because the run that follows reads the real bytes and cross-checks them
 * through {@link verifyCatalogSnapshot}. Resolving a stale entry therefore fails
 * *closed* at the run, instead of quietly simulating old content.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { isRecord } from "../contracts/primitives.ts";
import { parseCaseReference } from "../scenario/compile/reference.ts";
import { documentKindOf, selectScenarioCase } from "../scenario/compile/selection.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import { parseCatalogIndex, resolveEntryPath } from "./document.ts";
import { catalogIndexPathFor } from "./paths.ts";
import { isPackPath, type CatalogIndexEntry, type CatalogResolution } from "./types.ts";

export interface ResolveCatalogInput {
  readonly packageRoot: string;
  readonly catalogId: string;
  /** Explicit `--case` / Codemode `case`; null when the caller gave none. */
  readonly caseName?: string | null | undefined;
}

function refuse(issues: readonly ValidationIssue[]): CatalogResolution {
  return { ok: false, issues };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One reference as the index knows it; the error lists what is actually published. */
function unknownReference(catalogId: string, index: { readonly scenarios: readonly CatalogIndexEntry[] }): ValidationIssue {
  const available = index.scenarios.map((entry) => (isPackPath(entry.path) ? `${entry.reference}--${entry.case}` : entry.reference));
  const published = available.length === 0 ? "the index registers no scenario" : `available: ${[...available].sort().join(", ")}`;
  return validationIssue("invalid-value", `unknown catalogId "${catalogId}"; ${published}`, "/scenarios");
}

export function resolveCatalogReference(input: ResolveCatalogInput): CatalogResolution {
  const parsed = parseCaseReference(input.catalogId);
  if (!parsed.ok) return { ok: false, usage: parsed.issue };
  // The rows of one document share `reference`; a pack owns one row per case.
  const documentReference = `${parsed.reference.family}/${parsed.reference.carrier}`;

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
  const parsedIndex = parseCatalogIndex(value, indexPath);
  if (!parsedIndex.ok) return refuse(parsedIndex.issues);

  const rows = parsedIndex.index.scenarios.filter((candidate) => candidate.reference === documentReference);
  if (rows.length === 0) return refuse([unknownReference(input.catalogId, parsedIndex.index)]);

  const first = rows[0];
  if (first === undefined) return refuse([unknownReference(input.catalogId, parsedIndex.index)]);
  const kind = documentKindOf(first.path);
  if (kind === null) return refuse([validationIssue("invalid-path", `${first.path} is not a catalog scenario document`, "/scenarios")]);

  // A3 owns the selection rules; this layer only supplies what the catalog knows.
  const selection = selectScenarioCase({
    documentKind: kind,
    catalogReference: input.catalogId,
    ...(input.caseName === undefined || input.caseName === null ? {} : { case: input.caseName }),
    ...(kind === "pack" ? { caseNames: rows.map((row) => row.case) } : {}),
  });
  if (!selection.ok) return { ok: false, usage: selection.issue };

  const wanted = selection.caseName ?? first.case;
  const entry = rows.find((row) => row.case === wanted);
  if (entry === undefined) {
    return refuse([validationIssue("invalid-value", `case "${wanted}" is not registered for "${documentReference}"`, "/scenarios")]);
  }

  let path: string;
  try {
    path = resolveEntryPath(input.packageRoot, entry.path);
  } catch (error) {
    return refuse([validationIssue("invalid-path", messageOf(error), "/scenarios")]);
  }
  // Existence is a resolution fact, not a content fact: the digest is checked by the
  // run, against the bytes it actually read.
  if (!existsSync(path) || !statSync(path).isFile()) {
    return refuse([validationIssue("unreadable-source", `the catalog index names ${entry.path}, but no such file is published at ${path}`, "/scenarios")]);
  }
  return {
    ok: true,
    resolved: { indexPath, path, entry, caseName: isPackPath(entry.path) ? entry.case : null },
  };
}

/** True when a document is a catalog index at all (used by the read-back and by tests). */
export function looksLikeCatalogIndex(value: unknown): boolean {
  return isRecord(value) && typeof value["indexVersion"] === "number";
}
