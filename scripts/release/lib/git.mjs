import { spawnSync } from "node:child_process";
import { ReleaseError } from "./errors.mjs";

function runGit(args, options = {}) {
  const result = spawnSync("git", args, {
    cwd: options.cwd,
    encoding: options.encoding === null ? null : (options.encoding ?? "utf8"),
    input: options.input,
    env: options.env ?? process.env,
    maxBuffer: options.maxBuffer ?? 256 * 1024 * 1024,
    timeout: options.timeout ?? 120_000,
  });
  if (result.error !== undefined) {
    throw new ReleaseError("git-unavailable", `could not run git ${args.join(" ")}: ${result.error.message}`);
  }
  return result;
}

export function resolveCommit(repoRoot, ref) {
  const result = runGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: repoRoot });
  if (result.status !== 0) {
    throw new ReleaseError("git-ref-invalid", `ref ${JSON.stringify(ref)} is not a commit in ${repoRoot}`);
  }
  return result.stdout.trim();
}

export function commitDate(repoRoot, commit) {
  const result = runGit(["log", "-1", "--format=%cI", commit], { cwd: repoRoot });
  if (result.status !== 0) throw new ReleaseError("git-ref-invalid", `cannot read commit date for ${commit}`);
  return result.stdout.trim();
}

export function localBranchName(repoRoot, ref) {
  const candidate = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
  const result = runGit(["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`], { cwd: repoRoot });
  return result.status === 0 ? candidate : null;
}

export function listTree(repoRoot, commit) {
  const result = runGit(["ls-tree", "-r", "-z", commit], { cwd: repoRoot });
  if (result.status !== 0) {
    throw new ReleaseError("git-tree-unreadable", `cannot list the tree of ${commit} in ${repoRoot}: ${result.stderr.trim()}`);
  }
  const entries = [];
  for (const record of result.stdout.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    if (tab === -1) throw new ReleaseError("git-tree-unreadable", `malformed ls-tree record: ${record}`);
    const [mode, type, sha] = record.slice(0, tab).split(" ");
    const path = record.slice(tab + 1);
    entries.push({ mode, type, sha, path });
  }
  return entries;
}

export function readBlobs(repoRoot, shas) {
  const unique = [...new Set(shas)];
  if (unique.length === 0) return new Map();
  const input = unique.map((sha) => `${sha}\n`).join("");
  const result = runGit(["cat-file", "--batch"], { cwd: repoRoot, input, encoding: null });
  if (result.status !== 0) {
    throw new ReleaseError("git-blob-unreadable", `git cat-file failed: ${String(result.stderr ?? "").trim()}`);
  }
  const output = result.stdout;
  const blobs = new Map();
  let offset = 0;
  for (const expected of unique) {
    const newline = output.indexOf(0x0a, offset);
    if (newline === -1) throw new ReleaseError("git-blob-unreadable", `truncated cat-file header for ${expected}`);
    const header = output.subarray(offset, newline).toString("utf8");
    const [sha, type, sizeText] = header.split(" ");
    if (sha !== expected || type !== "blob") {
      throw new ReleaseError("git-blob-unreadable", `unexpected cat-file header ${JSON.stringify(header)} for ${expected}`);
    }
    const size = Number(sizeText);
    const start = newline + 1;
    const end = start + size;
    if (!Number.isInteger(size) || end > output.length) {
      throw new ReleaseError("git-blob-unreadable", `truncated cat-file payload for ${expected}`);
    }
    blobs.set(expected, Buffer.from(output.subarray(start, end)));
    offset = end + 1;
  }
  return blobs;
}

export function gitRun(args, options = {}) {
  return runGit(args, options);
}

export function gitOk(args, options = {}) {
  const result = runGit(args, options);
  if (result.status !== 0) {
    const detail = options.encoding === null ? String(result.stderr ?? "") : (result.stderr ?? "");
    throw new ReleaseError("git-command-failed", `git ${args.join(" ")} failed: ${detail.trim()}`);
  }
  return typeof result.stdout === "string" ? result.stdout.trim() : result.stdout;
}
