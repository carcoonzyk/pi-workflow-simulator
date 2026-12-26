import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { applyPublicAdaptations, assertFrozenEvidenceDigest, FROZEN_EVIDENCE_PATHS, resignLedgerProjection } from "./adapt.mjs";
import { rewriteCatalog } from "./catalog.mjs";
import { ReleaseError } from "./errors.mjs";
import { commitDate, gitOk, listTree, localBranchName, readBlobs, resolveCommit } from "./git.mjs";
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

function commitPublicTree(outDir, branch, date) {
  gitOk(["init", "-q", "-b", branch], { cwd: outDir });
  gitOk(["add", "-A", "-f"], { cwd: outDir });
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "carcoonzyk",
    GIT_AUTHOR_EMAIL: "carcoonzyk@users.noreply.github.com",
    GIT_COMMITTER_NAME: "carcoonzyk",
    GIT_COMMITTER_EMAIL: "carcoonzyk@users.noreply.github.com",
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  };
  gitOk(["-c", "commit.gpgsign=false", "commit", "-q", "-m", "Initial public release"], { cwd: outDir, env });
  return {
    treeSha: gitOk(["rev-parse", "HEAD^{tree}"], { cwd: outDir }).trim(),
    commitSha: gitOk(["rev-parse", "HEAD"], { cwd: outDir }).trim(),
  };
}

/**
 * A clone of the public repository has `origin/main`; the generated single-commit tree
 * carries the same tracking ref so the export-surface guard's baseline anchor resolves
 * locally exactly as it does after the mirror is cloned (pi-workflow-simulator#157).
 */
function publishRemoteTrackingRefs(outDir, branch, commit) {
  gitOk(["update-ref", "refs/remotes/origin/main", commit], { cwd: outDir });
  if (branch !== "main") gitOk(["update-ref", `refs/remotes/origin/${branch}`, commit], { cwd: outDir });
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
  const frozenPublicPaths = new Set();
  for (const [index, entry] of tree.entries()) {
    const newPath = mappings[index].newPath;
    const original = blobs.get(entry.sha);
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
  writeTree(outDir, files, modes);
  resignLedgerProjection({ outDir, repoRoot });
  const shas = commitPublicTree(outDir, branch, date);
  publishRemoteTrackingRefs(outDir, branch, shas.commitSha);
  return {
    outDir,
    branch,
    sourceRef: ref,
    sourceCommit: commit,
    date,
    files: files.size,
    ...shas,
  };
}
