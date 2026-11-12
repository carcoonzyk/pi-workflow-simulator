/**
 * Catalog Index writing (delivery contract #45 section 3; lane B4, ticket #59).
 *
 * One writer, one format: the bytes come from `buildCatalogIndex` and
 * `renderCatalogIndex`, so a hand-edited index cannot drift from the builder without
 * the next `npm run catalog:index` rewriting it.
 *
 * Two safety properties are worth the extra code:
 *
 * - **nothing is written when the build refuses.** A broken catalog document must not
 *   replace a good index with an empty one: the caller keeps the index it had.
 * - **the replacement is atomic.** The text is staged next to the target and renamed
 *   over it, so a reader sees either the old index or the new one, never half of each
 *   (the same transaction shape the draft writer uses for its current file).
 */
import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import { buildCatalogIndex, renderCatalogIndex } from "./build.ts";
import { catalogIndexPathFor, catalogRootFor } from "./paths.ts";

export interface CatalogIndexWriteInput {
  readonly packageRoot: string;
}

export type CatalogIndexWriteResult =
  | { readonly ok: true; readonly indexPath: string; readonly rows: number }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function writeCatalogIndex(input: CatalogIndexWriteInput): CatalogIndexWriteResult {
  const catalogRoot = catalogRootFor(input.packageRoot);
  const built = buildCatalogIndex({ packageRoot: input.packageRoot, catalogRoot });
  if (!built.ok) return { ok: false, issues: built.issues };

  const indexPath = catalogIndexPathFor(input.packageRoot);
  const staging = indexPath + "." + randomUUID() + ".tmp";
  try {
    // wx: a staging name that already exists is a fault, never a silent overwrite.
    writeFileSync(staging, renderCatalogIndex(built.index), { encoding: "utf8", flag: "wx" });
    renameSync(staging, indexPath);
  } catch (error) {
    rmSync(staging, { force: true });
    return {
      ok: false,
      issues: [validationIssue("unreadable-source", "the catalog index could not be written to " + indexPath + ": " + messageOf(error), "")],
    };
  }
  return { ok: true, indexPath, rows: built.index.scenarios.length };
}
