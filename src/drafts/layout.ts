import { lstatSync, mkdirSync, realpathSync, type Stats } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { granted, isMissing, messageOf, refusal, refused } from "./result.ts";
import {
  DRAFT_FILE_SUFFIX,
  DRAFT_TEMP_SUFFIX,
  DRAFTS_REVISIONS_DIR,
  type DraftLocation,
  type DraftLocationField,
  type DraftPaths,
  type DraftRefusal,
  type DraftResult,
} from "./types.ts";

/**
 * Draft path derivation, containment and escape refusal (lifecycle #40 section 2;
 * ticket #60 "symlink 目标拒绝、路径逃逸（../ 与绝对路径）拒绝").
 *
 * Everything the writer is allowed to touch is derived here, in one place, from
 * the incident/session/name triple. Two independent layers say no: a segment may
 * not carry a separator, a traversal or a leading slash at all, and the joined
 * result must still be inside the drafts root. A symlink at any existing level is
 * refused rather than followed, because following one would make the derived path
 * a decoration instead of a guarantee.
 */
/** A segment starts alphanumeric so "." and ".." can never be spelled; no separators. */
const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._#-]*$/u;
const MAX_SEGMENT_LENGTH = 128;
/** A revision key is a lowercase hex sha256 and nothing else. */
const CHECKSUM_PATTERN = /^[0-9a-f]{64}$/u;

/** lstat without throwing; null means "nothing is there yet", which most levels allow. */
function statOrNull(path: string): DraftResult<Stats | null> {
  try {
    return granted(lstatSync(path));
  } catch (error) {
    if (isMissing(error)) return granted(null);
    return refused(refusal("io-failure", `cannot inspect ${JSON.stringify(path)}: ${messageOf(error)}`, path));
  }
}

/**
 * The root must be absolute and, if it already exists, a real directory: a
 * symlinked root would make every derived path point outside the tree the layout
 * claims to own, so it is refused instead of resolved away.
 */
export function resolveDraftsRoot(draftsRoot: unknown): DraftResult<string> {
  if (typeof draftsRoot !== "string" || draftsRoot.trim().length === 0 || !isAbsolute(draftsRoot)) {
    return refused(refusal("invalid-root", `draftsRoot must be a non-empty absolute path, got ${JSON.stringify(draftsRoot)}`));
  }
  const root = resolve(draftsRoot);
  const stat = statOrNull(root);
  if (!stat.ok) return stat;
  if (stat.value === null) return granted(root);
  if (stat.value.isSymbolicLink()) {
    return refused(refusal("symlink-target", `the drafts root ${root} is a symlink; every draft path would escape the tree it derives`, root));
  }
  if (!stat.value.isDirectory()) {
    return refused(refusal("unexpected-entry", `the drafts root ${root} exists but is not a directory`, root));
  }
  return granted(root);
}

/** One address segment: no separator, no traversal, no leading dot, bounded length. */
export function classifyDraftSegment(value: unknown, field: DraftLocationField): DraftResult<string> {
  if (typeof value !== "string") {
    return refused(refusal("invalid-segment", `${field} must be a string, got ${JSON.stringify(value)}`));
  }
  if (value.trim().length === 0) {
    return refused(refusal("invalid-segment", `${field} must not be empty`));
  }
  if (value === "." || value === ".." || value.includes("/") || value.includes("\\") || value.includes("\u0000")) {
    return refused(refusal("path-escape", `${field} ${JSON.stringify(value)} is a path, not a single address segment`));
  }
  // A trailing dot would make "<name>..scenario.json"; the fragment namespace is
  // ours to keep unambiguous, so it is refused rather than normalised away.
  if (value.length > MAX_SEGMENT_LENGTH || value.endsWith(".") || !SEGMENT_PATTERN.test(value)) {
    return refused(
      refusal(
        "invalid-segment",
        `${field} ${JSON.stringify(value)} is not a slug: 1-${MAX_SEGMENT_LENGTH} characters from [A-Za-z0-9._#-], starting alphanumeric`,
      ),
    );
  }
  return granted(value);
}

/**
 * The containment layer: these must be *segments*, and the joined path must be the
 * root itself or a descendant of it. It refuses an absolute element before the join
 * as well, because `join` folds "/etc/passwd" into the root and would otherwise
 * report an escaped path as contained.
 */
export function containedPath(root: string, segments: readonly string[]): DraftResult<string> {
  const escaped = segments.find((segment) => isAbsolute(segment) || segment === "." || segment === "..");
  if (escaped !== undefined) {
    return refused(refusal("path-escape", `${JSON.stringify(escaped)} is a path, not a segment of ${root}`, root));
  }
  const joined = resolve(join(root, ...segments));
  if (joined !== root && !joined.startsWith(root + sep)) {
    return refused(refusal("path-escape", `${JSON.stringify(segments)} resolves to ${joined}, which is outside ${root}`, joined));
  }
  return granted(joined);
}

/**
 * Existing-directory levels are inspected, never created: reads must not write.
 * Each operation inspects exactly its own ancestors - a current read does not care
 * what shape the revisions directory has, and must not fail because of it.
 */
export function inspectDraftDirectory(path: string, purpose: string): DraftRefusal | null {
  const stat = statOrNull(path);
  if (!stat.ok) return stat.refusal;
  if (stat.value === null) return null;
  if (stat.value.isSymbolicLink()) return refusal("symlink-target", `${purpose} ${path} is a symlink; the layout refuses to follow it`, path);
  if (!stat.value.isDirectory()) return refusal("unexpected-entry", `${purpose} ${path} exists but is not a directory`, path);
  return null;
}

/**
 * The drafts root is the top of the tree this layout owns; its own parents belong
 * to the package layout, so they may be created in one recursive step - but the
 * result is then re-derived: if a symlink on the way makes the real directory
 * differ from the lexical root, every derived path would point somewhere else and
 * the root is refused.
 */
function ensureDraftsRoot(root: string): DraftRefusal | null {
  const existing = inspectDraftDirectory(root, "the drafts root");
  if (existing !== null) return existing;
  try {
    mkdirSync(root, { recursive: true });
  } catch (error) {
    return refusal("io-failure", `cannot create the drafts root ${root}: ${messageOf(error)}`, root);
  }
  const created = inspectDraftDirectory(root, "the drafts root");
  if (created !== null) return created;
  let real: string;
  try {
    real = realpathSync(root);
  } catch (error) {
    return refusal("io-failure", `cannot resolve the drafts root ${root}: ${messageOf(error)}`, root);
  }
  if (real !== root) {
    return refusal("symlink-target", `the drafts root ${root} is reached through a symlink and really lives at ${real}`, root);
  }
  return null;
}

/** One level at a time below the root, so nothing is created *through* a symlinked parent. */
function ensureDirectory(path: string, purpose: string): DraftRefusal | null {
  const existing = inspectDraftDirectory(path, purpose);
  if (existing !== null) return existing;
  try {
    mkdirSync(path);
  } catch (error) {
    // EEXIST is a lost race with another author, not a failure: the inspection
    // below decides whether what appeared is usable.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      return refusal("io-failure", `cannot create ${purpose} ${path}: ${messageOf(error)}`, path);
    }
  }
  return inspectDraftDirectory(path, purpose);
}

export function resolveDraftLocation(location: DraftLocation): DraftResult<DraftPaths> {
  const root = resolveDraftsRoot(location.draftsRoot);
  if (!root.ok) return root;
  const incident = classifyDraftSegment(location.incident, "incident");
  if (!incident.ok) return incident;
  const session = classifyDraftSegment(location.session, "session");
  if (!session.ok) return session;
  const name = classifyDraftSegment(location.name, "name");
  if (!name.ok) return name;

  const incidentDir = containedPath(root.value, [incident.value]);
  if (!incidentDir.ok) return incidentDir;
  const sessionDir = containedPath(root.value, [incident.value, session.value]);
  if (!sessionDir.ok) return sessionDir;
  const currentPath = containedPath(root.value, [incident.value, session.value, `${name.value}${DRAFT_FILE_SUFFIX}`]);
  if (!currentPath.ok) return currentPath;
  const revisionsDir = containedPath(root.value, [incident.value, session.value, DRAFTS_REVISIONS_DIR]);
  if (!revisionsDir.ok) return revisionsDir;

  for (const [path, purpose] of [
    [incidentDir.value, "the incident directory"],
    [sessionDir.value, "the session directory"],
  ] as const) {
    const blocked = inspectDraftDirectory(path, purpose);
    if (blocked !== null) return refused(blocked);
  }

  return granted({
    name: name.value,
    draftsRoot: root.value,
    incidentDir: incidentDir.value,
    sessionDir: sessionDir.value,
    revisionsDir: revisionsDir.value,
    currentPath: currentPath.value,
  });
}

/** Creates incident, session and revisions (in that order) for a write. */
export function ensureDraftDirectories(paths: DraftPaths): DraftResult<DraftPaths> {
  const root = ensureDraftsRoot(paths.draftsRoot);
  if (root !== null) return refused(root);
  for (const [path, purpose] of [
    [paths.incidentDir, "the incident directory"],
    [paths.sessionDir, "the session directory"],
    [paths.revisionsDir, "the revisions directory"],
  ] as const) {
    const blocked = ensureDirectory(path, purpose);
    if (blocked !== null) return refused(blocked);
  }
  return granted(paths);
}

/** The archive path of one content sha; the checksum is a key, never a path fragment. */
export function draftRevisionPath(paths: DraftPaths, checksum: unknown): DraftResult<string> {
  if (typeof checksum !== "string" || !CHECKSUM_PATTERN.test(checksum)) {
    return refused(refusal("invalid-segment", `a revision is addressed by a lowercase hex sha256, got ${JSON.stringify(checksum)}`));
  }
  return containedPath(paths.revisionsDir, [`${paths.name}.${checksum}${DRAFT_FILE_SUFFIX}`]);
}

/**
 * A file level the writer would replace or read: symlinks and directories are
 * named refusals, a missing file is not (both writers and readers decide what
 * absence means for them).
 */
export function inspectFileEntry(path: string, purpose: string): DraftRefusal | null {
  const stat = statOrNull(path);
  if (!stat.ok) return stat.refusal;
  if (stat.value === null) return null;
  if (stat.value.isSymbolicLink()) {
    return refusal("symlink-target", `${purpose} ${path} is a symlink; writing or reading through it would leave the drafts tree`, path);
  }
  if (!stat.value.isFile()) return refusal("unexpected-entry", `${purpose} ${path} exists but is not a regular file`, path);
  return null;
}

/** The temporary name a staging write uses; the suffix is the one .gitignore drops. */
export function stagingPathFor(target: string, token: string): string {
  return `${target}.${token}${DRAFT_TEMP_SUFFIX}`;
}
