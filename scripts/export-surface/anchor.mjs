/**
 * Where the ratchet's upper bound comes from (pi-workflow-simulator#97; oracle ruling
 * #92 comment 9915, ADR #89 section 4).
 *
 * The baseline may only shrink, so the comparison needs a commit that **predates the
 * change under review**. Comparing the working ledger with `HEAD` (the old default)
 * compares a change with itself: a brand-new finding added to the ledger in the same
 * commit is then indistinguishable from frozen debt.
 *
 * Three sources, in this order, and no fourth:
 *
 * 1. `--baseline-ref` - fixtures and diagnostics;
 * 2. `PWS_EXPORT_BASELINE_REF` - CI exports the pull-request base / the pushed-to commit;
 * 3. `git merge-base HEAD origin/main` - the local topic branch's fork point.
 *
 * An explicit value that cannot be resolved is **unavailable**, never a reason to fall
 * back: the caller then fails with `BASELINE_ANCHOR_UNAVAILABLE` instead of silently
 * emulating the old self-comparison. Resolution and *reading* the ledger at that commit
 * are separate (see `baseline.mjs`): this module only answers "which commit".
 */
import { spawnSync } from "node:child_process";

/** The CI channel. The workflow exports it; the entry only reads it. */
const BASELINE_ANCHOR_ENV = "PWS_EXPORT_BASELINE_REF";

/** Full commit object names are 40 lowercase hex; anything else is not a pin. */
const COMMIT_SHA = /^[0-9a-f]{40}$/u;

/**
 * @param {readonly string[]} argv
 * @param {string} cwd
 * @returns {{ ok: true, stdout: string } | { ok: false, reason: string }}
 */
function git(argv, cwd) {
  // Fixed locale: the reason string lands in the machine report, so it must not depend on
  // the operator's `LANG`.
  const result = spawnSync("git", ["-C", cwd, ...argv], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  if (result.error !== undefined) return { ok: false, reason: result.error.code ?? result.error.message };
  if (result.status !== 0) {
    return { ok: false, reason: (result.stderr ?? "").trim().split("\n")[0] || `git exited ${String(result.status)}` };
  }
  return { ok: true, stdout: result.stdout ?? "" };
}

/**
 * @param {string} root
 * @param {string} raw
 * @param {"explicit" | "environment"} resolvedBy
 * @returns {{ status: "resolved", ref: string, resolvedBy: string } | { status: "unavailable", ref: string, resolvedBy: string, reason: string }}
 */
function fromRef(root, raw, resolvedBy) {
  const ref = raw.trim();
  if (ref.length === 0) {
    return {
      status: "unavailable",
      ref: raw,
      resolvedBy,
      reason: `the ${resolvedBy === "explicit" ? "--baseline-ref" : BASELINE_ANCHOR_ENV} value is empty`,
    };
  }
  const resolved = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], root);
  if (resolved.ok === false) {
    return { status: "unavailable", ref, resolvedBy, reason: `\`${ref}\` is not a commit in this repository (${resolved.reason})` };
  }
  const sha = resolved.stdout.trim();
  if (!COMMIT_SHA.test(sha)) {
    return { status: "unavailable", ref, resolvedBy, reason: `git resolved \`${ref}\` to \`${sha}\`, which is not a full commit object name` };
  }
  return { status: "resolved", ref: sha, resolvedBy };
}

/**
 * @param {string} root
 * @returns {{ status: "resolved", ref: string, resolvedBy: string } | { status: "unavailable", ref: string, resolvedBy: string, reason: string }}
 */
function fromMergeBase(root) {
  const inside = git(["rev-parse", "--is-inside-work-tree"], root);
  if (inside.ok === false || inside.stdout.trim() !== "true") {
    return {
      status: "unavailable",
      ref: "origin/main",
      resolvedBy: "merge-base",
      reason: "not a git checkout, so `git merge-base HEAD origin/main` cannot be resolved",
    };
  }
  const base = git(["merge-base", "HEAD", "origin/main"], root);
  if (base.ok === false) {
    return { status: "unavailable", ref: "origin/main", resolvedBy: "merge-base", reason: `\`git merge-base HEAD origin/main\` failed (${base.reason})` };
  }
  const sha = base.stdout.trim();
  if (!COMMIT_SHA.test(sha)) {
    return { status: "unavailable", ref: "origin/main", resolvedBy: "merge-base", reason: `the merge base resolved to \`${sha}\`, which is not a full commit object name` };
  }
  return { status: "resolved", ref: sha, resolvedBy: "merge-base" };
}

/**
 * Resolve the commit the actionable baseline is compared against.
 *
 * @param {{ root: string, explicitRef?: string, env: Record<string, string | undefined> }} input
 * @returns {{ status: "resolved" | "unavailable", ref: string, resolvedBy: string, reason?: string }}
 */
export function resolveBaselineAnchor(input) {
  const { root, explicitRef, env } = input;
  if (explicitRef !== undefined) return fromRef(root, explicitRef, "explicit");
  if (Object.prototype.hasOwnProperty.call(env, BASELINE_ANCHOR_ENV)) {
    // Set-but-empty is an explicit empty value, not "unset": CI's own guard rejects it and
    // the entry has to agree, otherwise the merge-base fallback would quietly take over.
    return fromRef(root, env[BASELINE_ANCHOR_ENV] ?? "", "environment");
  }
  return fromMergeBase(root);
}
