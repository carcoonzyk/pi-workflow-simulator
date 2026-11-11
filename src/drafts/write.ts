import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { sha256OfBytes } from "./digest.ts";
import { draftRevisionPath, ensureDraftDirectories, inspectFileEntry, resolveDraftLocation, stagingPathFor } from "./layout.ts";
import { granted, isMissing, messageOf, refusal, refused } from "./result.ts";
import type { DraftLocation, DraftPaths, DraftRefusal, DraftResult, DraftWriteReceipt, DraftWriteResult } from "./types.ts";

/**
 * The one draft writer (lifecycle #40 section 2 "写入 helper 事务边界"; ticket #60).
 *
 * The transaction, in this order and no other:
 *
 * 1. derive and validate every path (layout.ts owns that);
 * 2. refuse a symlinked or non-regular current file;
 * 3. identical bytes are a **no-op** - not even the mtime moves;
 * 4. archive the previous bytes as `revisions/<name>.<oldSha>.scenario.json` with
 *    `wx` (an archive is never overwritten) *before* touching current, so an
 *    interruption leaves the old current readable next to its archive;
 * 5. stage the new bytes next to the target and `rename` them into place - one
 *    atomic step, so a reader sees the old document or the new one, never a mix;
 * 6. re-read the file and compare digests: the receipt is a measurement, not a hope.
 *
 * It does not parse, validate or normalise the bytes. An author may save a draft
 * that does not compile yet; `validate` is the surface that judges it.
 */
/** A write refusal: the same shape as a draft refusal, wrapped for this operation. */
function notWritten(value: DraftRefusal): DraftWriteResult {
  return { ok: false, refusal: value };
}

function stageAtomically(target: string, bytes: Uint8Array): DraftResult<string> {
  const temporary = stagingPathFor(target, randomBytes(6).toString("hex"));
  try {
    writeFileSync(temporary, bytes, { flag: "wx" });
  } catch (error) {
    return refused(refusal("io-failure", `cannot stage ${temporary}: ${messageOf(error)}`, temporary));
  }
  try {
    renameSync(temporary, target);
  } catch (error) {
    // The fragment is inert - nothing reads a `.tmp` - so a failed cleanup must not
    // replace the rename failure that actually explains the refusal.
    try {
      unlinkSync(temporary);
    } catch {
      /* the fragment stays on disk; the rename error is what gets reported */
    }
    return refused(refusal("io-failure", `cannot replace ${target} with its staged bytes: ${messageOf(error)}`, target));
  }
  return granted(target);
}

function readBytesIfPresent(path: string): DraftResult<Uint8Array | null> {
  try {
    return granted(readFileSync(path));
  } catch (error) {
    if (isMissing(error)) return granted(null);
    return refused(refusal("io-failure", `cannot read ${path}: ${messageOf(error)}`, path));
  }
}

/** Archives one previous byte identity; archiving the same sha twice is a no-op. */
function archiveRevision(paths: DraftPaths, previous: Uint8Array, checksum: string): DraftResult<string> {
  const target = draftRevisionPath(paths, checksum);
  if (!target.ok) return target;
  const blocked = inspectFileEntry(target.value, "the archived revision");
  if (blocked !== null) return refused(blocked);
  const existing = readBytesIfPresent(target.value);
  if (!existing.ok) return existing;
  if (existing.value !== null) {
    const found = sha256OfBytes(existing.value);
    if (found !== checksum) {
      return refused(
        refusal("revision-conflict", `the archive ${target.value} holds ${found}, but its name claims ${checksum}; refusing to overwrite evidence`, target.value),
      );
    }
    return target;
  }
  const staged = stageAtomically(target.value, previous);
  if (!staged.ok) return staged;
  return target;
}

export function writeDraftScenario(location: DraftLocation, bytes: Uint8Array): DraftWriteResult {
  if (!(bytes instanceof Uint8Array)) {
    return notWritten(refusal("io-failure", `draft bytes must be a Uint8Array, got ${typeof bytes}`));
  }
  const located = resolveDraftLocation(location);
  if (!located.ok) return located;
  const paths = ensureDraftDirectories(located.value);
  if (!paths.ok) return paths;

  const blocked = inspectFileEntry(paths.value.currentPath, "the current draft");
  if (blocked !== null) return notWritten(blocked);

  const previous = readBytesIfPresent(paths.value.currentPath);
  if (!previous.ok) return previous;
  const nextSha256 = sha256OfBytes(bytes);
  const previousSha256 = previous.value === null ? null : sha256OfBytes(previous.value);
  if (previousSha256 === nextSha256) {
    return {
      ok: true,
      receipt: { mode: "unchanged", path: paths.value.currentPath, sha256: nextSha256, previousSha256: null, revisionPath: null },
    };
  }

  let revisionPath: string | null = null;
  if (previous.value !== null && previousSha256 !== null) {
    const archived = archiveRevision(paths.value, previous.value, previousSha256);
    if (!archived.ok) return archived;
    revisionPath = archived.value;
  }

  const staged = stageAtomically(paths.value.currentPath, bytes);
  if (!staged.ok) return staged;

  const written = readBytesIfPresent(paths.value.currentPath);
  if (!written.ok) return written;
  const onDisk = written.value === null ? "" : sha256OfBytes(written.value);
  if (onDisk !== nextSha256) {
    return notWritten(
      refusal("io-failure", `the current draft ${paths.value.currentPath} holds ${onDisk}, not the ${nextSha256} that was written`, paths.value.currentPath),
    );
  }

  const receipt: DraftWriteReceipt = {
    mode: previous.value === null ? "created" : "updated",
    path: paths.value.currentPath,
    sha256: nextSha256,
    previousSha256,
    revisionPath,
  };
  return { ok: true, receipt };
}
