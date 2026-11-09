import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Locating the read-only upstream checkout this repository vendors from.
 *
 * Kept apart from `provenance.ts` because it answers a different question: not
 * "do these bytes match" but "which frozen commit is the comparison against".
 * The commit is read straight out of `.git` (no child process, no git binary),
 * and `availableUpstream` returns `undefined` for an absent or moved checkout so
 * the caller degrades to manifest anchoring instead of silently passing.
 */
export const BASELINE_COMMIT = "d85cc77024c745df19a84ed5b676ae2327331091";
export const UPSTREAM_ENV = "PI_SUBAGENTS_UPSTREAM";
export const DEFAULT_UPSTREAM = "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/参考/pi-subagents";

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

/** `undefined` when the checkout is absent: callers then fall back to manifest anchors. */
export function availableUpstream(_repositoryRoot: string): string | undefined {
	const candidate = process.env[UPSTREAM_ENV] ?? DEFAULT_UPSTREAM;
	if (!existsSync(join(candidate, "src/workflows/scripted-workflow.ts"))) return undefined;
	const commit = readUpstreamCommit(candidate);
	return commit === BASELINE_COMMIT ? candidate : undefined;
}
