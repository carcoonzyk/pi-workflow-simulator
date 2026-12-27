import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { loadVendorManifest } from "../../src/vendor/manifest.ts";

/**
 * Locating the read-only upstream checkout this repository vendors from.
 *
 * Kept apart from `provenance.ts` because it answers a different question: not
 * "do these bytes match" but "which frozen commit is the comparison against".
 * The commit is read straight out of `.git` (no child process, no git binary),
 * and `availableUpstream` returns `undefined` for an absent checkout so the
 * caller degrades to manifest anchoring instead of silently passing.
 *
 * The shared checkout's worktree is not a frozen fact (pi-workflow-simulator#106):
 * other lanes advance it. A checkout that has moved on but still carries the
 * baseline commit in its object store is therefore materialized file by file
 * under /mnt/tmp, with `.git/HEAD` pinning the commit, so every consumer reads
 * the immutable baseline bytes instead of whatever HEAD happens to be.
 */
export const BASELINE_COMMIT = "d85cc77024c745df19a84ed5b676ae2327331091";
export const UPSTREAM_ENV = "PI_SUBAGENTS_UPSTREAM";
export const DEFAULT_UPSTREAM = "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/参考/pi-subagents";
/** Deterministic /mnt/tmp snapshot root for the pinned commit (the design forbids /tmp). */
export const PINNED_SNAPSHOT = `/mnt/tmp/pi-workflow-simulator-upstream-${BASELINE_COMMIT}`;

/** Commit of the read-only upstream checkout, read without spawning git. */
export function readUpstreamCommit(upstreamRoot: string): string | undefined {
	const gitDir = join(upstreamRoot, ".git");
	if (!existsSync(join(gitDir, "HEAD"))) return undefined;
	const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
	if (!head.startsWith("ref: ")) return head;
	const ref = head.slice("ref: ".length).trim();
	const loose = join(gitDir, ref);
	if (existsSync(loose)) return readFileSync(loose, "utf8").trim();
	const packed = join(gitDir, "packed-refs");
	if (!existsSync(packed)) return undefined;
	for (const line of readFileSync(packed, "utf8").split("\n")) {
		const [sha, name] = line.trim().split(" ");
		if (name === ref && sha) return sha;
	}
	return undefined;
}

function hasBaselineCommit(upstreamRoot: string): boolean {
	const result = spawnSync("git", ["-C", upstreamRoot, "cat-file", "-e", `${BASELINE_COMMIT}^{commit}`], {
		encoding: "utf8",
		timeout: 30_000,
	});
	return result.error === undefined && result.status === 0;
}

function showBaselineFile(upstreamRoot: string, relativePath: string): string | undefined {
	const result = spawnSync("git", ["-C", upstreamRoot, "show", `${BASELINE_COMMIT}:${relativePath}`], {
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
		timeout: 30_000,
	});
	if (result.error !== undefined || result.status !== 0) return undefined;
	return result.stdout;
}

function writeAtomically(path: string, bytes: string): void {
	// Deterministic content + atomic rename: parallel test processes may both
	// materialize the same snapshot without ever exposing a partial file.
	const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
	writeFileSync(temporary, bytes);
	renameSync(temporary, path);
}

/**
 * Resolves `upstreamRoot` to a directory that carries the pinned baseline bytes.
 *
 * - A checkout already at BASELINE_COMMIT is returned as-is (unchanged behaviour).
 * - A checkout whose HEAD has moved on, but whose object store still contains
 *   the baseline commit, is materialized under `/mnt/tmp` from those immutable
 *   blobs with `.git/HEAD` pinned to the commit.
 * - Anything else returns `undefined`, so callers keep their fail-closed path.
 */
export function pinnedUpstreamRoot(upstreamRoot: string, repositoryRoot: string): string | undefined {
	if (!existsSync(join(upstreamRoot, ".git", "HEAD"))) return undefined;
	if (readUpstreamCommit(upstreamRoot) === BASELINE_COMMIT) return upstreamRoot;
	if (!hasBaselineCommit(upstreamRoot)) return undefined;
	const upstreamPaths = new Set(
		loadVendorManifest(repositoryRoot)
			.map((entry) => entry.upstreamPath)
			.filter((path): path is string => path !== undefined),
	);
	mkdirSync(join(PINNED_SNAPSHOT, ".git"), { recursive: true });
	for (const relativePath of [...upstreamPaths].sort()) {
		const bytes = showBaselineFile(upstreamRoot, relativePath);
		if (bytes === undefined) return undefined;
		const target = join(PINNED_SNAPSHOT, relativePath);
		mkdirSync(dirname(target), { recursive: true });
		writeAtomically(target, bytes);
	}
	writeAtomically(join(PINNED_SNAPSHOT, ".git", "HEAD"), `${BASELINE_COMMIT}\n`);
	return PINNED_SNAPSHOT;
}

/** `undefined` when the checkout is absent: callers then fall back to manifest anchors. */
export function availableUpstream(repositoryRoot: string): string | undefined {
	const candidate = process.env[UPSTREAM_ENV] ?? DEFAULT_UPSTREAM;
	if (!existsSync(join(candidate, "src/workflows/scripted-workflow.ts"))) return undefined;
	return pinnedUpstreamRoot(candidate, repositoryRoot);
}
