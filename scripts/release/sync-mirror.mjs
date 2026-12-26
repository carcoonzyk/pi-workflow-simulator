#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { PUBLIC_ANCHOR_REF } from "./lib/census-resign.mjs";
import { ReleaseError, reportError, usageError } from "./lib/errors.mjs";

const TOOL = "sync-mirror";
const USAGE = `usage: node scripts/release/sync-mirror.mjs [options]

  --repo <dir>        generated public-tree git repository (default: cwd)
  --remote <name|url> remote to push to (default: origin)
  --branch <name>     remote branch (default: main)
  --force-with-lease  allow replacing previous generated release commits
  --dry-run           print what would happen, push nothing
  --help              print this text

Fast-forward push is always preferred. A remote-only commit that is not a generated
release commit (author/committer carcoonzyk <carcoonzyk@users.noreply.github.com>,
subject "Initial public release", no parent) is refused as remote-has-unique-commits,
with or without --force-with-lease.

When the generated tree carries ${PUBLIC_ANCHOR_REF} (the public tree's
pre-release census baseline), it is pushed atomically alongside main, and a
main that is already up to date still repairs a missing remote anchor.
`;
const RELEASE_NAME = "carcoonzyk";
const RELEASE_EMAIL = "carcoonzyk@users.noreply.github.com";
const RELEASE_SUBJECT = "Initial public release";

function parseArgs(argv) {
  const options = { repo: process.cwd(), remote: "origin", branch: "main", forceWithLease: false, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") return { help: true, options };
    if (token === "--force-with-lease") {
      options.forceWithLease = true;
      continue;
    }
    if (token === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (["--repo", "--remote", "--branch"].includes(token) || token.startsWith("--repo=") || token.startsWith("--remote=") || token.startsWith("--branch=")) {
      const [flag, inline] = token.includes("=") ? token.split("=", 2) : [token, undefined];
      const value = inline ?? argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw usageError(TOOL, `${flag} needs a value`);
      options[flag.slice(2)] = value;
      if (inline === undefined) index += 1;
      continue;
    }
    throw usageError(TOOL, `unknown option ${JSON.stringify(token)}`);
  }
  return { help: false, options };
}

function git(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 120_000 });
  if (result.error !== undefined) throw new ReleaseError("git-unavailable", `could not run git: ${result.error.message}`);
  return result;
}

function mustGit(args, cwd, code) {
  const result = git(args, cwd);
  if (result.status !== 0) {
    throw new ReleaseError(code, `git ${args.join(" ")} failed: ${(result.stderr ?? "").trim()}`);
  }
  return (result.stdout ?? "").trim();
}

function localCommit(repo, ref) {
  const result = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], repo);
  if (result.status !== 0) return null;
  const sha = (result.stdout ?? "").trim();
  return sha.length > 0 ? sha : null;
}

function remoteRefOf(repo, remote, ref, label = ref) {
  const result = git(["ls-remote", remote, ref], repo);
  if (result.status !== 0) {
    throw new ReleaseError("remote-unreachable", `cannot read ${remote} ${label}: ${(result.stderr ?? "").trim()}`);
  }
  const line = (result.stdout ?? "").trim().split("\n").filter(Boolean)[0];
  return line === undefined ? null : line.split(/\s+/)[0];
}

function remoteHeadOf(repo, remote, branch) {
  return remoteRefOf(repo, remote, `refs/heads/${branch}`, branch);
}

function isGeneratedReleaseCommit(repo, sha) {
  const result = git(
    ["show", "-s", "--format=%an%x00%ae%x00%cn%x00%ce%x00%s%x00%P", sha],
    repo,
  );
  if (result.status !== 0) return false;
  const [authorName, authorEmail, committerName, committerEmail, subject, parents] = (result.stdout ?? "").trimEnd().split("\0");
  return (
    authorName === RELEASE_NAME &&
    authorEmail === RELEASE_EMAIL &&
    committerName === RELEASE_NAME &&
    committerEmail === RELEASE_EMAIL &&
    subject === RELEASE_SUBJECT &&
    parents === ""
  );
}

function push(repo, args) {
  const result = git(["push", ...args], repo);
  if (result.status !== 0) {
    throw new ReleaseError("push-rejected", `git push failed: ${(result.stderr ?? "").trim()}`);
  }
  return `${result.stderr ?? ""}${result.stdout ?? ""}`.trim();
}

function sync(options) {
  const repo = resolve(options.repo);
  const gitDirCheck = git(["rev-parse", "--git-dir"], repo);
  if (gitDirCheck.status !== 0) throw new ReleaseError("not-a-git-repo", `${repo} is not a git repository`);
  const localHead = mustGit(["rev-parse", "--verify", "HEAD^{commit}"], repo, "not-a-git-repo");
  const localAnchor = localCommit(repo, PUBLIC_ANCHOR_REF);
  const remoteHead = remoteHeadOf(repo, options.remote, options.branch);
  const remoteAnchor = localAnchor === null ? null : remoteRefOf(repo, options.remote, PUBLIC_ANCHOR_REF);
  const anchorRefspecs = localAnchor === null ? [] : [`+${PUBLIC_ANCHOR_REF}:${PUBLIC_ANCHOR_REF}`];
  const anchorNeedsPush = localAnchor !== null && remoteAnchor !== localAnchor;

  if (remoteHead === localHead) {
    if (!anchorNeedsPush) return { action: "up-to-date", localHead, remoteHead };
    if (options.dryRun) return { action: "would-push-anchor", localHead, remoteHead };
    push(repo, ["--atomic", options.remote, `+${PUBLIC_ANCHOR_REF}:${PUBLIC_ANCHOR_REF}`]);
    return { action: "anchor-pushed", localHead, remoteHead };
  }

  let remoteOnly = [];
  if (remoteHead !== null) {
    const fetched = git(["fetch", "-q", options.remote, `refs/heads/${options.branch}`], repo);
    if (fetched.status !== 0) {
      throw new ReleaseError("remote-unreachable", `cannot fetch ${options.remote} ${options.branch}: ${(fetched.stderr ?? "").trim()}`);
    }
    const listed = git(["rev-list", `${localHead}..${remoteHead}`], repo);
    if (listed.status !== 0) {
      throw new ReleaseError("remote-unreachable", `cannot inspect remote commits: ${(listed.stderr ?? "").trim()}`);
    }
    remoteOnly = (listed.stdout ?? "").trim().split("\n").filter(Boolean);
  }

  if (remoteOnly.length > 0) {
    const external = remoteOnly.filter((sha) => !isGeneratedReleaseCommit(repo, sha));
    if (external.length > 0) {
      throw new ReleaseError(
        "remote-has-unique-commits",
        `remote ${options.branch} has commits not present in the local public tree: ${external.join(", ")}; pull them back into the inner repo, regenerate the public tree, and retry`,
      );
    }
    if (!options.forceWithLease) {
      throw new ReleaseError(
        "force-push-refused",
        `remote ${options.branch} holds a previous generated release commit ${remoteHead}; pass --force-with-lease after confirming no external commits exist`,
      );
    }
    if (options.dryRun) {
      return { action: "would-force-with-lease", localHead, remoteHead };
    }
    push(repo, [
      "--atomic",
      `--force-with-lease=refs/heads/${options.branch}:${remoteHead}`,
      options.remote,
      `HEAD:refs/heads/${options.branch}`,
      ...anchorRefspecs,
    ]);
    return { action: "force-with-lease-pushed", localHead, remoteHead };
  }

  if (remoteHead !== null) {
    const ancestor = git(["merge-base", "--is-ancestor", remoteHead, localHead], repo);
    if (ancestor.status !== 0) {
      throw new ReleaseError("non-fast-forward", `remote ${options.branch} is not an ancestor of the local public tree`);
    }
  }
  if (options.dryRun) return { action: "would-push", localHead, remoteHead };
  push(repo, ["--atomic", options.remote, `HEAD:refs/heads/${options.branch}`, ...anchorRefspecs]);
  return { action: "pushed", localHead, remoteHead };
}

function main() {
  try {
    const { help, options } = parseArgs(process.argv.slice(2));
    if (help) {
      process.stdout.write(`${USAGE}\n`);
      return;
    }
    const result = sync(options);
    const from = result.remoteHead ?? "(absent)";
    process.stdout.write(`sync-mirror: ${result.action} ${options.remote} ${options.branch} ${from} -> ${result.localHead}\n`);
  } catch (error) {
    process.exitCode = reportError(TOOL, error);
  }
}

main();
