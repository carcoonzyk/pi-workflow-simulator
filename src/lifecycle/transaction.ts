import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildCatalogIndex, renderCatalogIndex } from "../catalog/build.ts";
import { parseCatalogIndex } from "../catalog/document.ts";
import { messageOf, refusal, refused, granted } from "./refusal.ts";
import { copyTree, sameSnapshot, sha256OfBytes, snapshotCatalog, type CatalogSnapshot } from "./staging.ts";
import type { CandidateDocument, LifecycleRefusal, LifecycleResult, PromotionFaults } from "./types.ts";

/**
 * The promotion transaction (lifecycle #40 section 8; ticket #61).
 *
 * `staging -> validate -> atomic swap`, in this order and no other:
 *
 * 1. **stage** a copy of the catalog plus the candidate's *reviewed bytes*, and let
 *    A4's builder produce the new index from that copy - so the index is never
 *    assembled here and every staged document (including a pack's unselected cases)
 *    is validated before anything moves;
 * 2. **move** the candidate into the catalog with one `rename`: a promotion is a
 *    move of the same bytes, not a copy with a rewritten identity;
 * 3. **commit** the rebuilt index with one `rename`;
 * 4. **read back** the moved file and the index, and compare them with what staging
 *    produced.
 *
 * Any failure after step 2 undoes steps 2 and 3 and then compares the catalog with
 * the pre-promotion snapshot; a mismatch is `rollback-failed`, never a quiet pass.
 * The candidate is restored from the in-memory review snapshot, so a runner that
 * corrupted the moved file cannot make the rollback restore corrupted bytes.
 */
export const CATALOG_INDEX_FILE = "catalog.index.json";

export interface StageInput {
  readonly packageRoot: string;
  readonly catalogRoot: string;
  /** Staging root; the caller owns its creation and removal. */
  readonly stagingRoot: string;
  readonly document: CandidateDocument;
}

export interface StagedCatalog {
  readonly stagedIndexPath: string;
  readonly indexText: string;
  readonly entries: number;
}

/** Builds and validates the index the promotion is about to publish. */
export function stageCatalog(input: StageInput): LifecycleResult<StagedCatalog> {
  const stagedCatalog = join(input.stagingRoot, "scenarios", "catalog");
  try {
    mkdirSync(join(input.stagingRoot, "scenarios"), { recursive: true });
    if (existsSync(input.catalogRoot)) copyTree(input.catalogRoot, stagedCatalog);
    else mkdirSync(stagedCatalog, { recursive: true });
    const stagedDocument = join(stagedCatalog, input.document.family, input.document.fileName);
    mkdirSync(dirname(stagedDocument), { recursive: true });
    // The reviewed bytes, not a second read of the candidate: what staging validates
    // is exactly what the reviewer bound.
    writeFileSync(stagedDocument, input.document.bytes);
  } catch (error) {
    return refused(refusal("staging-failed", `cannot stage the catalog under ${input.stagingRoot}: ${messageOf(error)}`, input.stagingRoot));
  }

  const built = buildCatalogIndex({ packageRoot: input.stagingRoot, catalogRoot: stagedCatalog });
  if (!built.ok) {
    const described = built.issues.map((issue) => `${issue.code} ${issue.pointer}: ${issue.message}`).join("; ");
    return refused(refusal("index-build-failed", `the staged catalog does not produce a valid index: ${described}`, stagedCatalog));
  }
  const indexText = renderCatalogIndex(built.index);
  const stagedIndexPath = join(stagedCatalog, CATALOG_INDEX_FILE);
  try {
    writeFileSync(stagedIndexPath, indexText);
  } catch (error) {
    return refused(refusal("staging-failed", `cannot stage the rebuilt index at ${stagedIndexPath}: ${messageOf(error)}`, stagedIndexPath));
  }
  return granted({ stagedIndexPath, indexText, entries: built.index.scenarios.length });
}

export interface CommitInput {
  readonly document: CandidateDocument;
  readonly candidatePath: string;
  readonly finalPath: string;
  readonly indexPath: string;
  readonly stagedIndexPath: string;
  readonly indexText: string;
  readonly catalogRoot: string;
  readonly snapshotBefore: CatalogSnapshot;
  readonly faults: PromotionFaults | undefined;
}

function injected(hook: (() => void) | undefined): Error | null {
  if (hook === undefined) return null;
  try {
    hook();
    return null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/** Parents of `path` that do not exist yet, outermost first. */
function missingAncestors(path: string, stopAt: string): readonly string[] {
  const missing: string[] = [];
  let current = path;
  while (current.startsWith(stopAt) && current !== stopAt && !existsSync(current)) {
    missing.unshift(current);
    current = dirname(current);
  }
  return missing;
}

export function commitTransaction(input: CommitInput): LifecycleResult<null> {
  const createdDirs: string[] = [];
  const oldIndexBytes = existsSync(input.indexPath) ? readFileSync(input.indexPath) : null;
  let fileCommitted = false;
  let indexCommitted = false;

  const undo = (): LifecycleRefusal | null => {
    if (indexCommitted) {
      try {
        if (oldIndexBytes === null) {
          if (existsSync(input.indexPath)) unlinkSync(input.indexPath);
        } else {
          writeFileSync(input.indexPath, oldIndexBytes);
        }
      } catch (error) {
        return refusal("rollback-failed", `cannot restore ${input.indexPath}: ${messageOf(error)}`, input.indexPath);
      }
    }
    if (fileCommitted) {
      try {
        if (existsSync(input.finalPath)) unlinkSync(input.finalPath);
        writeFileSync(input.candidatePath, input.document.bytes);
      } catch (error) {
        return refusal("rollback-failed", `cannot restore ${input.candidatePath}: ${messageOf(error)}`, input.candidatePath);
      }
    }
    for (const directory of [...createdDirs].reverse()) {
      try {
        rmdirSync(directory);
      } catch {
        // A directory that is not empty (or already gone) is not a half state: the
        // snapshot comparison below is what decides whether the rollback worked.
      }
    }
    return sameSnapshot(input.snapshotBefore, snapshotCatalog(input.catalogRoot));
  };

  const fail = (code: "file-commit-failed" | "index-commit-failed" | "verification-failed", message: string): LifecycleResult<null> => {
    const rollback = undo();
    if (rollback !== null) return refused(rollback);
    return refused(refusal(code, `${message}; the promotion was rolled back to the pre-promotion tree`, input.finalPath));
  };

  const interruptedBeforeMove = injected(input.faults?.beforeFileCommit);
  if (interruptedBeforeMove !== null) return refuseUnchanged(input, interruptedBeforeMove);
  try {
    for (const directory of missingAncestors(dirname(input.finalPath), input.catalogRoot)) {
      mkdirSync(directory);
      createdDirs.push(directory);
    }
    renameSync(input.candidatePath, input.finalPath);
    fileCommitted = true;
  } catch (error) {
    return fail("file-commit-failed", `cannot move ${input.candidatePath} into the catalog: ${messageOf(error)}`);
  }

  const interruptedBeforeIndex = injected(input.faults?.beforeIndexCommit);
  if (interruptedBeforeIndex !== null) {
    return fail("index-commit-failed", `the index commit was interrupted: ${messageOf(interruptedBeforeIndex)}`);
  }
  try {
    renameSync(input.stagedIndexPath, input.indexPath);
    indexCommitted = true;
  } catch (error) {
    return fail("index-commit-failed", `cannot commit the rebuilt index ${input.indexPath}: ${messageOf(error)}`);
  }

  const interruptedBeforeReadBack = injected(input.faults?.beforeVerification);
  if (interruptedBeforeReadBack !== null) {
    return fail("verification-failed", `the read-back was interrupted: ${messageOf(interruptedBeforeReadBack)}`);
  }
  try {
    const movedSha = sha256OfBytes(readFileSync(input.finalPath));
    if (movedSha !== input.document.sha256) {
      throw new Error(`the moved file hashes to ${movedSha}, not the reviewed ${input.document.sha256}`);
    }
    const written = readFileSync(input.indexPath, "utf8");
    if (written !== input.indexText) throw new Error("the committed index differs from the staged index");
    const parsed = parseCatalogIndex(JSON.parse(written), input.indexPath);
    if (!parsed.ok) {
      throw new Error(parsed.issues.map((issue) => `${issue.code} ${issue.pointer}: ${issue.message}`).join("; "));
    }
  } catch (error) {
    return fail("verification-failed", `the published evidence does not match the review: ${messageOf(error)}`);
  }
  return granted(null);
}

/** A refusal before anything moved: no rollback, but the snapshot still has to agree. */
function refuseUnchanged(input: CommitInput, error: Error): LifecycleResult<null> {
  const mismatch = sameSnapshot(input.snapshotBefore, snapshotCatalog(input.catalogRoot));
  if (mismatch !== null) return refused(mismatch);
  return refused(refusal("file-commit-failed", `the candidate commit was interrupted before the move: ${messageOf(error)}`, input.finalPath));
}
