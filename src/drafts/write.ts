import { randomBytes } from "node:crypto";
import { sha256OfBytes } from "./digest.ts";
import { NODE_FS_IO, type DraftIo } from "./io.ts";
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
 * 4. archive the previous bytes as `revisions/<name>.<oldSha>.scenario.json` by
 *    staging the complete bytes next to it and publishing the final name with a
 *    no-clobber `link` *before* touching current, so an interruption leaves the old
 *    current readable and either a complete archive or only an inert `.tmp`;
 *    a rival that publishes first wins the name and its bytes are verified, never
 *    overwritten (ticket #72: a reader must never see a half-written archive);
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

function readBytesIfPresent(io: DraftIo, path: string): DraftResult<Uint8Array | null> {
  try {
    return granted(io.readFile(path));
  } catch (error) {
    if (isMissing(error)) return granted(null);
    return refused(refusal("io-failure", `cannot read ${path}: ${messageOf(error)}`, path));
  }
}

/**
 * An archive whose name claims one sha is only usable if its bytes hash to it.
 * A mismatch is evidence corruption, not something to repair by overwriting.
 */
function verifyArchive(path: string, bytes: Uint8Array, checksum: string): DraftResult<string> {
  const found = sha256OfBytes(bytes);
  if (found !== checksum) {
    return refused(refusal("revision-conflict", `the archive ${path} holds ${found}, but its name claims ${checksum}; refusing to overwrite evidence`, path));
  }
  return granted(path);
}

/** Stages one fragment; the bytes are complete in it before any final name exists. */
function stageFragment(io: DraftIo, target: string, bytes: Uint8Array): DraftResult<string> {
  const temporary = stagingPathFor(target, randomBytes(6).toString("hex"));
  try {
    io.writeFileExclusive(temporary, bytes);
    return granted(temporary);
  } catch (error) {
    return refused(refusal("io-failure", `cannot stage ${temporary}: ${messageOf(error)}`, temporary));
  }
}

/**
 * Removes one staged fragment. The fragment is inert - nothing addresses it - so a
 * failed cleanup must not replace the outcome that actually explains the write; the
 * fragment is exactly what an interrupted writer is allowed to leave behind.
 */
function discardFragment(io: DraftIo, path: string): void {
  try {
    io.unlink(path);
  } catch {
    /* the fragment stays on disk; the archive (or its refusal) is what counts */
  }
}

/** Stages the new current bytes and swaps them in with one atomic rename. */
function stageAtomically(io: DraftIo, target: string, bytes: Uint8Array): DraftResult<string> {
  const staged = stageFragment(io, target, bytes);
  if (!staged.ok) return staged;
  try {
    io.rename(staged.value, target);
  } catch (error) {
    discardFragment(io, staged.value);
    return refused(refusal("io-failure", `cannot replace ${target} with its staged bytes: ${messageOf(error)}`, target));
  }
  return granted(target);
}

/**
 * Archives one previous byte identity; archiving the same sha twice is a no-op.
 *
 * A revision's name *is* its digest, which is what makes the archive evidence. The
 * bytes are therefore staged to a fragment first and the **final** name is
 * published with `link` - a hard link is atomic and refuses to clobber, so the
 * final name exists only as a link to complete bytes (ticket #72; C6 reproduced the
 * old `open(wx)` then `write` window at 2/360 children). Losing the race
 * (`EEXIST`) is not an error: the winner published the same bytes, and they are
 * verified before they are trusted.
 */
function archiveRevision(io: DraftIo, paths: DraftPaths, previous: Uint8Array, checksum: string): DraftResult<string> {
  const target = draftRevisionPath(paths, checksum);
  if (!target.ok) return target;
  const blocked = inspectFileEntry(target.value, "the archived revision");
  if (blocked !== null) return refused(blocked);
  const existing = readBytesIfPresent(io, target.value);
  if (!existing.ok) return existing;
  if (existing.value !== null) return verifyArchive(target.value, existing.value, checksum);

  const staged = stageFragment(io, target.value, previous);
  if (!staged.ok) return staged;
  try {
    io.link(staged.value, target.value);
  } catch (error) {
    discardFragment(io, staged.value);
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      return refused(refusal("io-failure", `cannot publish the archive ${target.value}: ${messageOf(error)}`, target.value));
    }
    // Another writer published this exact archive between the read above and this
    // link; the bytes on disk are the ones that decide, not who won. They are
    // complete because the winner published them the same way.
    const raced = readBytesIfPresent(io, target.value);
    if (!raced.ok) return raced;
    if (raced.value === null) {
      return refused(refusal("io-failure", `the archive ${target.value} vanished between its publication and its verification`, target.value));
    }
    return verifyArchive(target.value, raced.value, checksum);
  }
  // The name now refers to complete bytes; the remaining hard link to the same
  // inode is disposable, and an interrupted cleanup leaves only an inert fragment.
  discardFragment(io, staged.value);
  return granted(target.value);
}

/**
 * How many stage-and-verify attempts one write may make (ticket #161). After
 * `stageAtomically` another writer's atomic replace is a legal interleaving, not a
 * failure: this writer re-reads current, archives the version that won, stages its
 * bytes again and re-verifies. The bound keeps a permanently-replaced writer from
 * spinning; only exhaustion is `io-failure`.
 */
const MAX_WRITE_ATTEMPTS = 8;

export function writeDraftScenario(location: DraftLocation, bytes: Uint8Array, io: DraftIo = NODE_FS_IO): DraftWriteResult {
  if (!(bytes instanceof Uint8Array)) {
    return notWritten(refusal("io-failure", `draft bytes must be a Uint8Array, got ${typeof bytes}`));
  }
  const located = resolveDraftLocation(location);
  if (!located.ok) return located;
  const paths = ensureDraftDirectories(located.value);
  if (!paths.ok) return paths;

  const blocked = inspectFileEntry(paths.value.currentPath, "the current draft");
  if (blocked !== null) return notWritten(blocked);

  const nextSha256 = sha256OfBytes(bytes);
  let previousSha256: string | null = null;
  let revisionPath: string | null = null;
  for (let attempt = 1; ; attempt += 1) {
    const previous = readBytesIfPresent(io, paths.value.currentPath);
    if (!previous.ok) return previous;
    const currentSha256 = previous.value === null ? null : sha256OfBytes(previous.value);
    if (currentSha256 === nextSha256) {
      if (attempt === 1) {
        return {
          ok: true,
          receipt: { mode: "unchanged", path: paths.value.currentPath, sha256: nextSha256, previousSha256: null, revisionPath: null },
        };
      }
      // A rival published the same bytes while this write was retrying: the
      // current already holds them, and the receipt names what this write replaced.
      const receipt: DraftWriteReceipt = {
        mode: previousSha256 === null ? "created" : "updated",
        path: paths.value.currentPath,
        sha256: nextSha256,
        previousSha256,
        revisionPath,
      };
      return { ok: true, receipt };
    }

    previousSha256 = currentSha256;
    revisionPath = null;
    if (previous.value !== null && currentSha256 !== null) {
      const archived = archiveRevision(io, paths.value, previous.value, currentSha256);
      if (!archived.ok) return archived;
      revisionPath = archived.value;
    }

    const staged = stageAtomically(io, paths.value.currentPath, bytes);
    if (!staged.ok) return staged;

    const written = readBytesIfPresent(io, paths.value.currentPath);
    if (!written.ok) return written;
    const onDisk = written.value === null ? "" : sha256OfBytes(written.value);
    if (onDisk === nextSha256) {
      const receipt: DraftWriteReceipt = {
        mode: previousSha256 === null ? "created" : "updated",
        path: paths.value.currentPath,
        sha256: nextSha256,
        previousSha256,
        revisionPath,
      };
      return { ok: true, receipt };
    }
    if (attempt >= MAX_WRITE_ATTEMPTS) {
      return notWritten(
        refusal(
          "io-failure",
          `the current draft ${paths.value.currentPath} holds ${onDisk}, not the ${nextSha256} that was written after ${MAX_WRITE_ATTEMPTS} attempts`,
          paths.value.currentPath,
        ),
      );
    }
    // A rival replaced current between this writer's rename and its verification;
    // the next lap re-reads the new current, archives it, and stages these bytes again.
  }
}
