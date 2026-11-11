/**
 * Catalog Index data types (delivery contract #45 section 3; lane A4, ticket #53).
 *
 * `catalog.index.json` is a **discovery** index, never a content source of truth:
 * it maps a logical `<family>/<name>` reference to a package-relative path and to
 * the sha256 the file had when the index was built. A run that resolved a
 * `catalogId` still reads the real bytes, recomputes the digest and re-derives the
 * identity from the document's own `meta`; a stale index therefore fails closed
 * instead of silently driving a simulation with the wrong content.
 */
import type { ValidationIssue } from "../scenario/json/issues.ts";

/** The one index format this build writes and reads. */
export const CATALOG_INDEX_VERSION = 1;
/** Package-relative location of the index inside the published catalog directory. */
export const CATALOG_INDEX_FILE = "catalog.index.json";
/** Package-relative catalog directory (drafts/candidates are never indexed). */
export const CATALOG_SUBDIR = "scenarios/catalog";

export interface CatalogIndexEntry {
  readonly reference: string;
  readonly path: string;
  readonly sha256: string;
}

export interface CatalogIndex {
  readonly indexVersion: 1;
  readonly contractVersion: 2;
  readonly scenarios: readonly CatalogIndexEntry[];
}

export type CatalogIndexParse =
  | { readonly ok: true; readonly index: CatalogIndex }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export interface CatalogResolved {
  readonly indexPath: string;
  /** Absolute path of the scenario file the index names (lexically joined, not read). */
  readonly path: string;
  readonly entry: CatalogIndexEntry;
}

export type CatalogResolution =
  | { readonly ok: true; readonly resolved: CatalogResolved }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** The runtime cross-check of an index entry against the bytes actually read. */
export type CatalogSnapshotVerification = { readonly ok: true } | { readonly ok: false; readonly issues: readonly ValidationIssue[] };
