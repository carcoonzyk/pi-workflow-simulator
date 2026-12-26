import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { messageOf, refusal } from "./refusal.ts";
import type { LifecycleRefusal, LifecycleResult } from "./types.ts";
import { granted, refused } from "./refusal.ts";

/**
 * The catalog's on-disk state, as one comparable value (lifecycle #40 section 8).
 *
 * Rollback is claimed, not assumed: the promotion snapshots the tree before it
 * touches anything and compares the tree again after undoing a failed commit. If the
 * comparison fails the refusal says `rollback-failed` instead of pretending the
 * pre-promotion state came back.
 */
const INDEX_FILE = "catalog.index.json";

export interface CatalogSnapshot {
  /** Every regular file under the catalog, relative to it and POSIX-spelled, sorted. */
  readonly files: readonly string[];
  /** Digest of the index file's bytes, or null when the catalog has no index yet. */
  readonly indexSha256: string | null;
}

export function sha256OfBytes(bytes: Buffer | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sha256OfFile(path: string): LifecycleResult<string> {
  try {
    return granted(sha256OfBytes(readFileSync(path)));
  } catch (error) {
    return refused(refusal("verification-failed", `cannot hash ${path}: ${messageOf(error)}`, path));
  }
}

function filesUnder(root: string): readonly string[] {
  const found: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else found.push(relative(root, absolute).split(sep).join("/"));
    }
  };
  if (existsSync(root)) visit(root);
  return found.sort();
}

export function snapshotCatalog(catalogRoot: string): CatalogSnapshot {
  const indexPath = join(catalogRoot, INDEX_FILE);
  let indexSha256: string | null = null;
  if (existsSync(indexPath) && lstatSync(indexPath).isFile()) {
    indexSha256 = sha256OfBytes(readFileSync(indexPath));
  }
  return { files: filesUnder(catalogRoot), indexSha256 };
}

/** Null when the two snapshots agree; the refusal that says so when they do not. */
export function sameSnapshot(expected: CatalogSnapshot, actual: CatalogSnapshot): LifecycleRefusal | null {
  const missing = expected.files.filter((file) => !actual.files.includes(file));
  const extra = actual.files.filter((file) => !expected.files.includes(file));
  if (missing.length === 0 && extra.length === 0 && expected.indexSha256 === actual.indexSha256) return null;
  return refusal(
    "rollback-failed",
    `the catalog did not return to its pre-promotion state: missing ${JSON.stringify(missing)}, extra ${JSON.stringify(extra)}, index ${expected.indexSha256} -> ${actual.indexSha256}`,
    "",
  );
}

/** Copies one tree into another; the staged catalog is what the index is built from. */
export function copyTree(source: string, target: string): void {
  cpSync(source, target, { recursive: true, dereference: true });
}
