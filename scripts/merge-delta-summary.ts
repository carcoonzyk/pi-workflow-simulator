/**
 * The pure half of `npm run merge:delta` — a merge preflight that measures two
 * different things and refuses to conflate them (pi-workflow-simulator#83).
 *
 * Why this exists: #78's ticket recorded "2 files / 509 insertions" for a research
 * branch. That number was measured **relative to the merge base**. The carrier then
 * asserted "the merge must change exactly 2 paths", and when main already held all
 * eight commits as patch-equivalent twins the merge changed **zero** paths — so a
 * scope rule spelled as equality called a correct publish a drift.
 *
 * Two measurements, both required:
 *
 * - **branch delta** = `diff <merge base> <source>`: what the branch changed since
 *   it forked. This is the number a ticket usually quotes.
 * - **tree delta** = `diff <target> <merge result>`: what merging the branch into the
 *   target will actually change. This is the number a scope gate must judge.
 *
 * The naive spelling `diff <target> <source>` is *not* that number: when the branch is
 * behind the target it lists every path the target gained since the fork, i.e. files the
 * merge will not touch at all. #78's own pair shows it — 721 paths by two-dot diff, 0 by
 * the merge result.
 *
 * They differ exactly when the target already contains the work under a different
 * history (cherry-pick, rebase, patch-equivalent twins). That is a fact about the
 * repository, not an error, so it is reported as a named divergence instead of
 * being resolved silently in either direction.
 *
 * The scope gate is therefore **subset**, not equality: an empty tree delta is the
 * empty subset and is legal. The one case that must never pass quietly is "the
 * commits are not all paired but the merge brings nothing" — there, two facts
 * disagree and a human has to adjudicate, so the verdict is a named refusal.
 *
 * Everything here is pure: the git plumbing lives in `merge-delta.mjs`, which is
 * why these decisions can be pinned by unit guards rather than by a repository's
 * history.
 */

/** Named outcomes; every one of them is reachable from a stated fact. */
export type MergeDeltaVerdict =
  /** The merge brings no path change and every commit is patch-paired (or the branch is empty). */
  | "ancestry-only"
  /** The merge brings paths, all of them inside the allowed set. */
  | "subset"
  /** The merge brings at least one path outside the allowed set. */
  | "scope-drift"
  /** No allowed set was declared, so both deltas are reported and nothing is gated. */
  | "unscoped"
  /** No path change, but the commits are not all paired: the two facts disagree. */
  | "unexplained-empty";

/** One source commit and the target commit that already carries its patch. */
export interface MergeCommitPair {
  readonly commit: string;
  readonly twin: string;
}

/** Everything the decision needs, already collected from git. */
export interface MergeDeltaInput {
  readonly target: string;
  readonly source: string;
  readonly base: string;
  readonly branchDeltaPaths: readonly string[];
  readonly treeDeltaPaths: readonly string[];
  readonly twins: readonly MergeCommitPair[];
  readonly unpairedCommits: readonly string[];
  /** `null` means "no scope declared" — different from an empty allowed set. */
  readonly allowedPaths: readonly string[] | null;
}

/** The report a caller prints or asserts on; `lines` is the same facts as text. */
export interface MergeDeltaReport {
  readonly verdict: MergeDeltaVerdict;
  readonly accepted: boolean;
  readonly divergence: "branch-vs-tree" | "same";
  readonly target: string;
  readonly source: string;
  readonly base: string;
  readonly branchDeltaPaths: readonly string[];
  readonly treeDeltaPaths: readonly string[];
  readonly outOfScope: readonly string[];
  readonly twinPairs: readonly MergeCommitPair[];
  readonly unpairedCommits: readonly string[];
  readonly twinCount: number;
  readonly unpairedCount: number;
  readonly exact: boolean;
  readonly lines: readonly string[];
}

/** The two independent pairing facts that have to agree. */
export interface PairingFacts {
  readonly cherryPaired: readonly string[];
  readonly cherryUnpaired: readonly string[];
  readonly twins: readonly MergeCommitPair[];
}

export interface PairingCheck {
  readonly ok: boolean;
  readonly mismatches: readonly string[];
}

/** Code-unit order, not locale order: a report must be byte-identical on every machine. */
function compareStrings(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function sortedUnique(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort(compareStrings);
}

function samePaths(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function verdictOf(facts: {
  readonly treeDelta: readonly string[];
  readonly branchDelta: readonly string[];
  readonly unpaired: readonly string[];
  readonly allowed: readonly string[] | null;
  readonly outOfScope: readonly string[];
}): MergeDeltaVerdict {
  if (facts.treeDelta.length > 0) {
    if (facts.allowed === null) return "unscoped";
    return facts.outOfScope.length === 0 ? "subset" : "scope-drift";
  }
  // No path change. Legal when the branch has no content delta at all, or when every
  // commit is patch-paired; a branch delta with missing twins is a real contradiction.
  if (facts.branchDelta.length > 0 && facts.unpaired.length > 0) return "unexplained-empty";
  return "ancestry-only";
}

/**
 * Decide, with the two deltas kept apart and the scope judged as a subset.
 *
 * `exact` is reported separately from `subset` so a reviewer can see whether the
 * merge covered the allowed set or merely stayed inside it — "inside" is the rule,
 * "exactly" is only a description.
 */
export function classifyMergeDelta(input: MergeDeltaInput): MergeDeltaReport {
  const branchDelta = sortedUnique(input.branchDeltaPaths);
  const treeDelta = sortedUnique(input.treeDeltaPaths);
  const unpaired = sortedUnique(input.unpairedCommits);
  const allowed = input.allowedPaths === null ? null : sortedUnique(input.allowedPaths);
  const outOfScope = allowed === null ? [] : treeDelta.filter((path) => !allowed.includes(path));
  const exact = allowed !== null && samePaths(treeDelta, allowed);
  const divergence: "branch-vs-tree" | "same" = samePaths(branchDelta, treeDelta) ? "same" : "branch-vs-tree";
  const verdict = verdictOf({ treeDelta, branchDelta, unpaired, allowed, outOfScope });
  const report: MergeDeltaReport = {
    verdict,
    accepted: verdict === "ancestry-only" || verdict === "subset" || verdict === "unscoped",
    divergence,
    target: input.target,
    source: input.source,
    base: input.base,
    branchDeltaPaths: branchDelta,
    treeDeltaPaths: treeDelta,
    outOfScope,
    twinPairs: [...input.twins].sort((left, right) => compareStrings(left.commit, right.commit)),
    unpairedCommits: unpaired,
    twinCount: input.twins.length,
    unpairedCount: unpaired.length,
    exact,
    lines: [],
  };
  return { ...report, lines: formatMergeDelta(report) };
}

/**
 * `git cherry` says *whether* a patch is already in the target; the patch-id table
 * says *which* commit carries it. When they disagree, one of the two measurements is
 * wrong and the preflight must say so instead of picking the friendlier answer.
 *
 * The two hints are deliberately different sources: `cherry` is git's own verdict,
 * the table is built from `git patch-id --stable`. Agreement is therefore evidence.
 */
export function checkPairing(facts: PairingFacts): PairingCheck {
  const mismatches: string[] = [];
  const bySource = new Map<string, string>();
  const twinUses = new Map<string, number>();
  for (const entry of facts.twins) {
    const previous = bySource.get(entry.commit);
    if (previous !== undefined && previous !== entry.twin) {
      mismatches.push(`${entry.commit} is paired with both ${previous} and ${entry.twin}`);
    }
    bySource.set(entry.commit, entry.twin);
    twinUses.set(entry.twin, (twinUses.get(entry.twin) ?? 0) + 1);
  }
  for (const [twin, uses] of [...twinUses.entries()].sort()) {
    if (uses > 1) mismatches.push(`${twin} is the twin of two source commits; one target commit cannot serve twice`);
  }
  for (const sha of sortedUnique(facts.cherryPaired)) {
    if (!bySource.has(sha)) {
      mismatches.push(`${sha} is reported patch-equivalent by git cherry but has no patch-id twin`);
    }
  }
  for (const sha of sortedUnique(facts.cherryUnpaired)) {
    if (bySource.has(sha)) {
      mismatches.push(`${sha} is reported unpaired by git cherry but has a patch-id twin ${String(bySource.get(sha))}`);
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}

/**
 * One delta block: the count and the qualifier are the fact, the paths are the detail.
 *
 * The qualifier is an explicit argument rather than something inferred from `label`:
 * deriving "relative to the merge base" from the string "branch-delta" would silently
 * relabel the block if a label were ever renamed, and the line-level assertions that
 * read these two headers would go quietly wrong with it.
 */
function pathBlock(label: string, qualifier: string, paths: readonly string[]): string[] {
  const lines = [`${label} (${String(paths.length)} paths, ${qualifier})`];
  for (const path of paths) lines.push(`  - ${path}`);
  if (paths.length === 0) lines.push("  (none)");
  return lines;
}

/**
 * The text form is the evidence: both deltas with their own labels, the divergence,
 * the twin table, and every refusal spelled out. A reader must be able to re-derive
 * the verdict from these lines alone.
 */
export function formatMergeDelta(report: MergeDeltaReport): readonly string[] {
  const lines: string[] = [
    `MERGE-DELTA: ${report.verdict}`,
    `target: ${report.target}`,
    `source: ${report.source}`,
    `base: ${report.base}`,
    ...pathBlock("branch-delta", "relative to the merge base", report.branchDeltaPaths),
    ...pathBlock("tree-delta", "what the merge brings", report.treeDeltaPaths),
    `divergence: ${report.divergence}`,
    `patch-twins (${String(report.twinCount)} pairs, ${String(report.unpairedCount)} unpaired)`,
  ];
  for (const entry of report.twinPairs ?? []) lines.push(`  - ${entry.commit} -> ${entry.twin}`);
  if (report.twinCount === 0) lines.push("  (none)");
  if (report.unpairedCount > 0) lines.push(`unpaired-commits: ${report.unpairedCommits.join(", ")}`);
  if (report.verdict === "unexplained-empty") lines.push(`unexplained: ${report.unpairedCommits.join(", ")}`);
  lines.push(`out-of-scope: ${report.outOfScope.length === 0 ? "none" : report.outOfScope.join(", ")}`);
  if (report.exact) lines.push("scope: exactly the allowed set");
  return lines;
}
