/**
 * Git fixtures for the baseline-anchor teeth (pi-workflow-simulator#97).
 *
 * The ratchet's upper bound is a commit that predates the change, so the fixtures have to
 * be **checkouts**, not bare directories: the guard resolves
 * `git merge-base HEAD origin/main` (or the CI/`--baseline-ref` value) and then reads the
 * ledger at that commit. A fixture that only writes files would prove nothing about the
 * production shape and could not tell "no delta" apart from "nothing compared".
 *
 * Every helper asserts on git's own exit status: a silently failed `git commit` would turn
 * a "the anchor is the base" test into a "the anchor is whatever exists" test.
 */
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

export interface GitResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Deterministic, non-interactive git: no prompt, no system config, no editor. */
export function git(root: string, args: readonly string[]): GitResult {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
  });
  if (result.error !== undefined) throw new Error(`git ${args[0] ?? ""} could not start: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function expectOk(result: GitResult, what: string): GitResult {
  if (result.status !== 0) throw new Error(`${what} failed (${String(result.status)}): ${result.stderr.trim()}`);
  return result;
}

/** A repository whose identity and signing policy are local, so a host config cannot leak in. */
export function initGitRepo(root: string): void {
  if (existsSync(join(root, ".git"))) return;
  expectOk(git(root, ["init", "--quiet", "--initial-branch=main"]), "git init");
  expectOk(git(root, ["config", "user.email", "guard@example.invalid"]), "git config user.email");
  expectOk(git(root, ["config", "user.name", "export-surface guard"]), "git config user.name");
  expectOk(git(root, ["config", "commit.gpgsign", "false"]), "git config commit.gpgsign");
}

export function revParse(root: string, ref: string): string {
  const result = expectOk(git(root, ["rev-parse", "--verify", `${ref}^{commit}`]), `git rev-parse ${ref}`);
  return result.stdout.trim();
}

/** Commit the whole working tree (fixtures own their directory) and return the commit. */
export function commitAll(root: string, message: string): string {
  initGitRepo(root);
  expectOk(git(root, ["add", "--all"]), "git add");
  expectOk(git(root, ["commit", "--quiet", "--no-gpg-sign", "--allow-empty", "-m", message]), "git commit");
  return revParse(root, "HEAD");
}

export function setOriginMain(root: string, ref: string): void {
  expectOk(git(root, ["update-ref", "refs/remotes/origin/main", revParse(root, ref)]), "git update-ref refs/remotes/origin/main");
}

/**
 * Make the current tree the base commit: commit it and point `origin/main` at it, which is
 * the commit `git merge-base HEAD origin/main` resolves to while the test keeps working.
 */
export function pinAnchor(root: string, message = "fixture: freeze the ledger at the anchor"): string {
  const sha = commitAll(root, message);
  setOriginMain(root, sha);
  return sha;
}

/** A `git archive` copy: no checkout, so no anchor can be resolved (the C negative slot). */
export function removeGit(root: string): void {
  rmSync(join(root, ".git"), { recursive: true, force: true });
}
