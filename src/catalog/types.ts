/**
 * Catalog Index data types (map #37 / contract #43 section 2; lane A4, ticket #53).
 *
 * Contract #43 is an **incremental revision of the earlier index shape**: every entry
 * carries the *case* it selects, because a `.pack.json` is one file holding two or
 * more simulatible cases. Without the field a case could never be addressed through
 * the published catalog, and the index would have to pretend a pack is one scenario.
 *
 * `catalog.index.json` is a **discovery** index, never a content source of truth: it
 * maps a logical reference (plus case) to a package-relative path and to the sha256
 * the file had when the index was built. A run that resolved a `catalogId` still
 * reads the real bytes, recomputes the digest and re-derives the identity from the
 * document's own `meta`; a stale index therefore fails closed instead of silently
 * driving a simulation with the wrong content.
 */
import type { ScenarioUsageIssue } from "../scenario/compile/usage.ts";
import type { ValidationIssue } from "../scenario/json/issues.ts";

/** The one index format this build writes and reads. */
export const CATALOG_INDEX_VERSION = 1;
/** Package-relative location of the index inside the published catalog directory. */
export const CATALOG_INDEX_FILE = "catalog.index.json";
/** Package-relative catalog directory (drafts/candidates are never indexed). */
export const CATALOG_SUBDIR = "scenarios/catalog";

/**
 * One published case.
 *
 * - single scenario (`.scenario.json`): `reference = <family>/<name>`,
 *   `case = meta.name`, so the effective reference is `reference`;
 * - carrier case (`.pack.json`): `reference = <family>/<carrier>`,
 *   `case = case.name`, so the effective reference is
 *   `<family>/<carrier>--<case>` (spelled by `packCaseReference`, never here).
 */
export interface CatalogIndexEntry {
  readonly reference: string;
  readonly path: string;
  readonly sha256: string;
  readonly case: string;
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
  /** The case a run must simulate when the entry is a pack; null for a single scenario. */
  readonly caseName: string | null;
}

/**
 * Three outcomes: resolved, a *document* refusal (index unreadable/invalid, path
 * escape, ...), or a *usage* refusal (the call selected wrongly: a double case
 * selection, a missing case, a case on a single scenario). They are different kinds
 * of failure and both surfaces map them differently, so they are different values.
 */
export type CatalogResolution =
  | { readonly ok: true; readonly resolved: CatalogResolved }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] }
  | { readonly ok: false; readonly usage: ScenarioUsageIssue };

/** The runtime cross-check of an index entry against the bytes actually read. */
export type CatalogSnapshotVerification =
  | { readonly ok: true }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** `.pack.json` holds carrier cases; `.scenario.json` is exactly one scenario. */
export function isPackPath(path: string): boolean {
  return path.endsWith(".pack.json");
}
