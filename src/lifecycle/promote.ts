import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, rmSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { loadCandidateDocument } from "./candidate.ts";
import { createLocator, scanCandidates, scanCatalog, type ScenarioDirectoryEntry } from "./locator.ts";
import { refused } from "./refusal.ts";
import { sha256OfFile, snapshotCatalog } from "./staging.ts";
import { assessReview } from "./review.ts";
import { checkTeeth } from "./teeth.ts";
import { CATALOG_INDEX_FILE, commitTransaction, stageCatalog } from "./transaction.ts";
import type { CandidateDocument, LifecycleRefusal, LifecycleResult, PromotionReceipt, PromotionRequest, PromotionResult } from "./types.ts";

/**
 * Candidate -> catalog promotion (lifecycle #40 sections 3-4, 8-9; ticket #61).
 *
 * The gate order is the contract's own order ("先跑 catalog profile 和 reference
 * 冲突检查；审核期间只读 candidate。PASS 时必须读取 reviewer 本人的最终评论"):
 *
 * 1. the candidate path is inside `scenarios/candidates` and is a regular file;
 * 2. it loads under the **catalog** profile (source/teeth/reviewRef mandatory); a
 *    pack is judged as a whole;
 * 3. its references conflict with nothing already published - in the catalog or
 *    among its sibling candidates;
 * 4. a fresh reviewer's PASS names exactly these bytes;
 * 5. every declared teeth control reruns into exactly the declared failure set;
 * 6. stage, move, commit the index, read back.
 *
 * Until step 5 the candidate is only *read*: every refusal above leaves its bytes
 * and the catalog untouched, which is what "审核期间字节冻结" measures.
 */
function resolveCandidatePath(request: PromotionRequest): LifecycleResult<string> {
  const root = resolve(request.candidatesRoot);
  const path = resolve(request.candidatePath);
  if (!isAbsolute(request.candidatePath) || (path !== root && !path.startsWith(root + sep))) {
    return refused({
      code: "candidate-outside-candidates",
      message: `${request.candidatePath} is not inside ${root}; a promotion only ever moves a candidate`,
      path: request.candidatePath,
    });
  }
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return refused({ code: "candidate-missing", message: `no candidate exists at ${path}`, path });
  }
  if (stat.isSymbolicLink()) {
    return refused({ code: "candidate-symlink", message: `${path} is a symlink; promoting it would publish bytes from outside the candidate tree`, path });
  }
  if (!stat.isFile()) {
    return refused({ code: "candidate-missing", message: `${path} exists but is not a regular file`, path });
  }
  return { ok: true, value: path };
}

/** The first reference the candidate would collide with, or null. */
function findConflict(
  entries: readonly ScenarioDirectoryEntry[],
  document: CandidateDocument,
  finalPath: string,
): LifecycleRefusal | null {
  for (const entry of entries) {
    if (entry.path === document.path) continue;
    if (!document.caseReferences.includes(entry.reference)) continue;
    return {
      code: "reference-conflict",
      message: `"${entry.reference}" is already published by ${entry.path}; a promotion may not duplicate or overwrite a logical identity`,
      path: entry.path,
    };
  }
  if (existsSync(finalPath)) {
    return { code: "reference-conflict", message: `the catalog already holds ${finalPath}; ${document.reference} cannot be promoted twice`, path: finalPath };
  }
  return null;
}

export async function promoteCandidate(request: PromotionRequest): Promise<PromotionResult> {
  const stagingRoot = join(resolve(request.packageRoot), `.promotion-${randomBytes(6).toString("hex")}`);
  try {
    const candidatePath = resolveCandidatePath(request);
    if (!candidatePath.ok) return candidatePath;

    const document = loadCandidateDocument(candidatePath.value);
    if (!document.ok) return document;
    const doc = document.value;

    const catalog = scanCatalog({ packageRoot: request.packageRoot, candidatesRoot: request.candidatesRoot, catalogRoot: request.catalogRoot });
    if (!catalog.ok) return catalog;
    const peers = scanCandidates({ packageRoot: request.packageRoot, candidatesRoot: request.candidatesRoot, catalogRoot: request.catalogRoot });
    if (!peers.ok) return peers;

    const finalPath = join(resolve(request.catalogRoot), doc.family, doc.fileName);
    const indexPath = join(resolve(request.catalogRoot), CATALOG_INDEX_FILE);
    const conflict = findConflict([...catalog.value, ...peers.value], doc, finalPath);
    if (conflict !== null) return { ok: false, refusal: conflict };

    const review = await assessReview({
      reviewRef: doc.reviewRef,
      source: request.reviewSource,
      reviewer: request.reviewer,
      requester: request.requester,
      actualSha256: doc.sha256,
    });
    if (!review.ok) return review;

    const teeth = await checkTeeth({
      teeth: doc.teeth,
      locate: createLocator([...catalog.value, ...peers.value]),
      run: request.runTeeth,
    });
    if (!teeth.ok) return teeth;

    // Re-measure the candidate after the gates: the bytes that move must still be
    // the bytes the reviewer and the teeth runs saw.
    const stillTheSame = sha256OfFile(candidatePath.value);
    if (!stillTheSame.ok) return stillTheSame;
    if (stillTheSame.value !== doc.sha256) {
      return {
        ok: false,
        refusal: {
          code: "review-sha-mismatch",
          message: `${candidatePath.value} hashed to ${doc.sha256} when it was reviewed and to ${stillTheSame.value} now; the final bytes must be reviewed again`,
          path: candidatePath.value,
        },
      };
    }

    const staged = stageCatalog({ packageRoot: request.packageRoot, catalogRoot: request.catalogRoot, stagingRoot, document: doc });
    if (!staged.ok) return staged;

    const snapshotBefore = snapshotCatalog(request.catalogRoot);
    const committed = commitTransaction({
      document: doc,
      candidatePath: candidatePath.value,
      finalPath,
      indexPath,
      stagedIndexPath: staged.value.stagedIndexPath,
      indexText: staged.value.indexText,
      catalogRoot: request.catalogRoot,
      snapshotBefore,
      faults: request.faults,
    });
    if (!committed.ok) return committed;

    const receipt: PromotionReceipt = {
      reference: doc.reference,
      caseReferences: [...doc.caseReferences].sort(),
      sha256: doc.sha256,
      reviewSha256: review.value.sha256,
      round: review.value.round,
      reviewer: request.reviewer.trim(),
      candidatePath: candidatePath.value,
      catalogPath: finalPath,
      index: { path: indexPath, entries: staged.value.entries },
      teeth: teeth.value,
    };
    return { ok: true, receipt };
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }
}
