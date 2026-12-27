import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { applyPublicAdaptations, assertFrozenEvidenceDigest, FROZEN_EVIDENCE_PATHS, resignLedgerProjection } from "./adapt.mjs";
import { rewriteCatalog } from "./catalog.mjs";
import { PUBLIC_ANCHOR_REF, rebuildPublicCensus, verifySourceCensus } from "./census-resign.mjs";
import { ReleaseError } from "./errors.mjs";
import { commitDate, gitOk, listTree, localBranchName, readBlobs, resolveCommit } from "./git.mjs";
import { assertNoStructuredTokenLeaks } from "./internal-token.mjs";
import { applyRenames, assertPathMappings, loadRenameMap, renamePath } from "./rename.mjs";
import { decodeUtf8, isBinary, sanitizeText } from "./sanitize.mjs";

export const REQUIRED_IGNORES = ["scenarios/drafts/", "scenarios/candidates/", "scripts/release/"];

function isExcluded(path) {
  return (
    path === "scripts/release" ||
    path.startsWith("scripts/release/") ||
    path.startsWith("scenarios/drafts/") ||
    path.startsWith("scenarios/candidates/")
  );
}

function ensurePublicGitignore(files) {
  let text = "";
  const current = files.get(".gitignore");
  if (current !== undefined) {
    const decoded = isBinary(current) ? null : decodeUtf8(current);
    if (decoded === null) throw new ReleaseError("gitignore-invalid", ".gitignore in the source tree is not UTF-8 text");
    text = decoded;
  }
  const missing = REQUIRED_IGNORES.filter((line) => !text.split("\n").includes(line));
  if (missing.length > 0) {
    if (text !== "" && !text.endsWith("\n")) text += "\n";
    if (text !== "") text += "\n";
    text += "# Public release tree: drafts, candidates and release tooling never ship.\n";
    text += `${missing.join("\n")}\n`;
  }
  files.set(".gitignore", Buffer.from(text, "utf8"));
}

function assertSafeOutDir(repoRoot, outDir) {
  const root = resolve(repoRoot);
  const out = resolve(outDir);
  if (out === "/" || out === root || root.startsWith(out + sep)) {
    throw new ReleaseError("out-dir-unsafe", `refusing to write the public tree at ${out}`);
  }
}

function writeTree(outDir, files, modes) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const path of [...files.keys()].sort()) {
    if (path.startsWith("/") || path.split("/").includes("..")) {
      throw new ReleaseError("path-unsafe", `refusing to write unsafe public path ${path}`);
    }
    const absolute = join(outDir, ...path.split("/"));
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, files.get(path));
    chmodSync(absolute, modes.get(path) === "100755" ? 0o755 : 0o644);
  }
}

const ANCHOR_MESSAGE = "Pre-release census baseline";

function commitEnv(date) {
  return {
    ...process.env,
    GIT_AUTHOR_NAME: "carcoonzyk",
    GIT_AUTHOR_EMAIL: "carcoonzyk@users.noreply.github.com",
    GIT_COMMITTER_NAME: "carcoonzyk",
    GIT_COMMITTER_EMAIL: "carcoonzyk@users.noreply.github.com",
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  };
}

/**
 * Commit the public tree as it stands before the census re-sign on `PUBLIC_ANCHOR_REF`.
 *
 * The baseline ratchet needs a committed copy that predates the release change (#97), and
 * the public branch history is a single initial commit (#123). The anchor is therefore a
 * separate root commit object (deterministic identity/date, message "Pre-release census
 * baseline") recorded on a non-branch ref: `git log` on the branch still shows one commit,
 * while the guard compares the release ledger with this pre-change snapshot instead of
 * with itself.
 */
function createBaselineAnchor(outDir, date) {
  gitOk(["add", "-A", "-f"], { cwd: outDir });
  const tree = gitOk(["write-tree"], { cwd: outDir }).trim();
  const anchorSha = gitOk(["commit-tree", tree, "-m", ANCHOR_MESSAGE], { cwd: outDir, env: commitEnv(date) }).trim();
  gitOk(["update-ref", PUBLIC_ANCHOR_REF, anchorSha], { cwd: outDir });
  return anchorSha;
}

function commitPublicRelease(outDir, date, files) {
  gitOk(["add", "-A", "-f"], { cwd: outDir });
  const staged = gitOk(["ls-files", "-z"], { cwd: outDir })
    .split("\0")
    .filter((path) => path.length > 0)
    .sort();
  const expected = [...files.keys()].sort();
  if (staged.join("\0") !== expected.join("\0")) {
    const extra = staged.filter((path) => !expected.includes(path));
    const missing = expected.filter((path) => !staged.includes(path));
    throw new ReleaseError(
      "public-tree-unexpected-files",
      `staged paths differ from the public tree: extra=[${extra.join(", ")}] missing=[${missing.join(", ")}]`,
    );
  }
  gitOk(["-c", "commit.gpgsign=false", "commit", "-q", "-m", "Initial public release"], { cwd: outDir, env: commitEnv(date) });
  return {
    treeSha: gitOk(["rev-parse", "HEAD^{tree}"], { cwd: outDir }).trim(),
    commitSha: gitOk(["rev-parse", "HEAD"], { cwd: outDir }).trim(),
  };
}

export function buildPublicTree(options) {
  const repoRoot = resolve(options.repoRoot);
  const outDir = resolve(options.outDir);
  assertSafeOutDir(repoRoot, outDir);
  const entries = loadRenameMap(options.mapPath);
  const ref = options.ref ?? "HEAD";
  const commit = resolveCommit(repoRoot, ref);
  const date = commitDate(repoRoot, commit);
  const detected = ref === "HEAD" ? null : localBranchName(repoRoot, ref);
  const branch = options.branch ?? detected ?? "main";

  const tree = listTree(repoRoot, commit).filter((entry) => entry.type === "blob" && !isExcluded(entry.path));
  const mappings = tree.map((entry) => ({ oldPath: entry.path, newPath: renamePath(entry.path, entries) }));
  assertPathMappings(mappings);
  const blobs = readBlobs(repoRoot, tree.map((entry) => entry.sha));

  const files = new Map();
  const modes = new Map();
  const sourceFiles = new Map();
  const frozenPublicPaths = new Set();
  for (const [index, entry] of tree.entries()) {
    const newPath = mappings[index].newPath;
    const original = blobs.get(entry.sha);
    sourceFiles.set(entry.path, original);
    let buffer = original;
    if (FROZEN_EVIDENCE_PATHS.has(entry.path)) {
      // Frozen evidence keeps its authoring-time bytes; renaming them would invalidate the
      // digest its provenance records and its own file name carries.
      assertFrozenEvidenceDigest(entry.path, original);
      frozenPublicPaths.add(newPath);
    } else if (!isBinary(original)) {
      const text = decodeUtf8(original);
      if (text !== null) {
        const renamed = applyRenames(text, entries);
        const sanitized = sanitizeText(newPath, renamed);
        if (sanitized !== text) buffer = Buffer.from(sanitized, "utf8");
      }
    }
    files.set(newPath, buffer);
    modes.set(newPath, entry.mode);
  }

  ensurePublicGitignore(files);
  rewriteCatalog(files, frozenPublicPaths);
  applyPublicAdaptations(files);
  assertNoStructuredTokenLeaks(files);
  writeTree(outDir, files, modes);
  verifySourceCensus({ sourceFiles, probeDir: outDir });
  resignLedgerProjection({ outDir, repoRoot });
  gitOk(["init", "-q", "-b", branch], { cwd: outDir });
  const anchorSha = createBaselineAnchor(outDir, date);
  const census = rebuildPublicCensus({ outDir, repoRoot, anchorRef: PUBLIC_ANCHOR_REF, expectedPaths: new Set(files.keys()) });
  const shas = commitPublicRelease(outDir, date, files);
  return {
    outDir,
    branch,
    sourceRef: ref,
    sourceCommit: commit,
    date,
    files: files.size,
    ...shas,
    anchorRef: PUBLIC_ANCHOR_REF,
    anchorSha,
    census,
  };
}
