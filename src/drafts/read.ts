import { readFileSync } from "node:fs";
import { sha256OfBytes } from "./digest.ts";
import { draftRevisionPath, inspectDraftDirectory, inspectFileEntry, resolveDraftLocation } from "./layout.ts";
import { isMissing, messageOf, refusal } from "./result.ts";
import type { DraftLocation, DraftReadResult, DraftRefusal, DraftRefusalCode } from "./types.ts";

/**
 * Reading a draft and its content-sha revisions (lifecycle #40 section 2: "loader
 * 可同时读取 current 和指定 revisions，content sha 去重"; ticket #60).
 *
 * A revision is addressed by its **content sha**. The digest in the file name is
 * recomputed from the bytes on every read, so a tampered or half-written archive
 * is a named refusal instead of evidence. Nothing here parses the document: the
 * bytes go to the caller, which is where the A1 loader computes the identity.
 */
/** A read refusal: the same shape as a draft refusal, wrapped for this operation. */
function unreadable(value: DraftRefusal): DraftReadResult {
  return { ok: false, refusal: value };
}

function readAt(path: string, missing: DraftRefusalCode, purpose: string): DraftReadResult {
  const blocked = inspectFileEntry(path, purpose);
  if (blocked !== null) return unreadable(blocked);
  try {
    const bytes = readFileSync(path);
    return { ok: true, file: { path, bytes, sha256: sha256OfBytes(bytes) } };
  } catch (error) {
    if (isMissing(error)) return unreadable(refusal(missing, `${purpose} ${path} does not exist`, path));
    return unreadable(refusal("io-failure", `cannot read ${purpose} ${path}: ${messageOf(error)}`, path));
  }
}

/** The current bytes of one draft. */
export function readDraftScenario(location: DraftLocation): DraftReadResult {
  const located = resolveDraftLocation(location);
  if (!located.ok) return located;
  return readAt(located.value.currentPath, "current-missing", "the current draft");
}

/** One archived byte identity, verified against the sha that names it. */
export function readDraftRevision(location: DraftLocation, checksum: string): DraftReadResult {
  const located = resolveDraftLocation(location);
  if (!located.ok) return located;
  // The archive lives one level deeper than the current draft, so its own directory
  // is this operation's ancestor and is inspected here (and only here).
  const blocked = inspectDraftDirectory(located.value.revisionsDir, "the revisions directory");
  if (blocked !== null) return unreadable(blocked);
  const path = draftRevisionPath(located.value, checksum);
  if (!path.ok) return path;
  const read = readAt(path.value, "revision-missing", "the archived revision");
  if (!read.ok) return read;
  if (read.file.sha256 !== checksum) {
    return unreadable(
      refusal("revision-sha-mismatch", `the archive ${path.value} holds ${read.file.sha256}, but its name claims ${checksum}`, path.value),
    );
  }
  return read;
}
