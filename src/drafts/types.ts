/**
 * Draft lifecycle data types (lifecycle #40 section 2; lane B1, ticket #60).
 *
 * A draft is an **author-side** artifact: scenarios/drafts/<incident>/<session>/
 * <name>.scenario.json holds the current bytes and revisions/<name>.<sha>.scenario.json
 * holds every byte identity it used to have. The content sha *is* the revision
 * (identity #42 section 1 forbids a self-reported revision field), so an archive
 * name is a digest and an archive body must hash to it.
 *
 * The vocabulary below is closed on purpose: every way the writer can say no is a
 * name a caller can branch on, because "the write failed" is not something an
 * author tool can report.
 */
/** Root of the draft tree, relative to the package/repository root. */
export const DRAFTS_SUBDIR = "scenarios/drafts";
/** The only file extension a draft may have; a draft is one scenario document. */
export const DRAFT_FILE_SUFFIX = ".scenario.json";
/** Subdirectory of a session that holds content-sha revisions. */
export const DRAFTS_REVISIONS_DIR = "revisions";
/** Suffix of every staging fragment the writer creates (ignored by git, never read). */
export const DRAFT_TEMP_SUFFIX = ".tmp";

/** Closed vocabulary of draft refusals; each one names a distinct broken rule. */
export const DRAFT_REFUSAL_CODES = [
  "invalid-root",
  "invalid-segment",
  "path-escape",
  "symlink-target",
  "unexpected-entry",
  "current-missing",
  "revision-missing",
  "revision-conflict",
  "revision-sha-mismatch",
  "io-failure",
] as const;
export type DraftRefusalCode = (typeof DRAFT_REFUSAL_CODES)[number];

/** One named refusal: what was refused, where, and why. */
export interface DraftRefusal {
  readonly code: DraftRefusalCode;
  readonly message: string;
  /** Offending path, or the empty string when the input never became a path. */
  readonly path: string;
}

/** Tagged result of a draft operation. */
export type DraftResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: DraftRefusal };

/** Which logical identity a draft is addressed by. draftsRoot must be absolute. */
export interface DraftLocation {
  readonly draftsRoot: string;
  readonly incident: string;
  readonly session: string;
  readonly name: string;
}

/** The three segments a location is built from; named so a refusal can name the field. */
export type DraftLocationField = "incident" | "session" | "name";

/** Every path of one draft, derived in exactly one place. */
export interface DraftPaths {
  /** The validated draft name; the current and revision file names are derived from it. */
  readonly name: string;
  readonly draftsRoot: string;
  readonly incidentDir: string;
  readonly sessionDir: string;
  readonly revisionsDir: string;
  readonly currentPath: string;
}

/** A draft file as read from disk: the bytes and the digest of exactly those bytes. */
export interface DraftFile {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

/** created = first write, updated = replaced bytes, unchanged = the no-op. */
export type DraftWriteMode = "created" | "updated" | "unchanged";

/** What one write did, spelled so a caller never has to re-read the file to know. */
export interface DraftWriteReceipt {
  readonly mode: DraftWriteMode;
  readonly path: string;
  readonly sha256: string;
  /** Digest of the bytes this write replaced; null when there were none. */
  readonly previousSha256: string | null;
  /** Archived revision this write created; null when nothing was archived. */
  readonly revisionPath: string | null;
}

export type DraftWriteResult =
  | { readonly ok: true; readonly receipt: DraftWriteReceipt }
  | { readonly ok: false; readonly refusal: DraftRefusal };

export type DraftReadResult =
  | { readonly ok: true; readonly file: DraftFile }
  | { readonly ok: false; readonly refusal: DraftRefusal };
