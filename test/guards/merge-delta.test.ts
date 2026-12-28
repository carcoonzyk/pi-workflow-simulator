import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  checkPairing,
  classifyMergeDelta,
  formatMergeDelta,
  type MergeCommitPair,
  type MergeDeltaInput,
} from "../../scripts/merge-delta-summary.ts";

/**
 * `npm run merge:delta` is the merge preflight that #78 needed and did not have
 * (pi-workflow-simulator#83, derived from the oracle ruling in #78 comment 9815).
 *
 * The failure it guards is a **measurement** failure, not a code failure: #78's
 * ticket said "2 files / 509 insertions", which was true *relative to the merge
 * base*, and the carrier turned it into "the merge must change exactly 2 files".
 * main already held all eight commits as patch-equivalent twins, so the merge
 * changed **zero** paths — and a scope rule spelled as equality would have called
 * that a drift and blocked a correct publish.
 *
 * So the pinned facts are:
 *
 * - the branch delta (rel merge base) and the tree delta (rel target) are two
 *   different measurements and are always reported side by side, with the
 *   disagreement named instead of silently resolving to one of them;
 * - the scope gate is **subset** (`actual ⊆ allowed`), and the empty set is a
 *   legal subset — that single case is the regression this file exists for;
 * - patch twins are evidence, not a comment: an unpaired commit with no tree
 *   delta is a named refusal instead of a pass nobody can explain;
 * - a contradiction between `git cherry` and the patch-id table is refused by
 *   name rather than resolved by picking the friendlier of the two.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RUNNER = join(ROOT, "scripts", "merge-delta.mjs");

/** #78's real twin mapping (387519e→12765b7 … ed846d0→4e7d9f4), as measured. */
const EIGHT_TWINS: readonly MergeCommitPair[] = [
  { commit: "387519e", twin: "12765b7" },
  { commit: "338a611", twin: "44897e9" },
  { commit: "85a14ac", twin: "135fa88" },
  { commit: "21e4c2f", twin: "9a85254" },
  { commit: "0fa6cbc", twin: "87bc5fb" },
  { commit: "1863f4b", twin: "bb4db0f" },
  { commit: "81c3401", twin: "4783459" },
  { commit: "ed846d0", twin: "4e7d9f4" },
];
const DESIGN_PATHS = ["CONTEXT.md", "docs/research/2026-11-11-node24-json-scenario-validation.md"] as const;

function scenario(over: {
  readonly branchDeltaPaths?: readonly string[];
  readonly treeDeltaPaths?: readonly string[];
  readonly twins?: readonly MergeCommitPair[];
  readonly unpairedCommits?: readonly string[];
  readonly allowedPaths?: readonly string[] | null;
}): MergeDeltaInput {
  return {
    target: "5bd827841fdb1b9be8bef4ee21b9a79f3af74348",
    source: "research/node24-json-validation",
    base: "c47aaf2",
    branchDeltaPaths: over.branchDeltaPaths ?? [],
    treeDeltaPaths: over.treeDeltaPaths ?? [],
    twins: over.twins ?? [],
    unpairedCommits: over.unpairedCommits ?? [],
    allowedPaths: over.allowedPaths === undefined ? null : over.allowedPaths,
  };
}

test("#78's shape is an ancestry-only merge, not a scope drift", () => {
  // The exact pair the ticket names: 8 commits whose patches main already holds,
  // a 2-path branch delta relative to the fork point, and a 0-path tree delta.
  const report = classifyMergeDelta(
    scenario({
      branchDeltaPaths: [...DESIGN_PATHS],
      treeDeltaPaths: [],
      twins: EIGHT_TWINS,
      allowedPaths: [...DESIGN_PATHS],
    }),
  );

  assert.equal(report.verdict, "ancestry-only", "an empty tree delta inside the allowed set is ancestry-only");
  assert.equal(report.accepted, true, "the publish in #78 was correct; the preflight must not refuse it");
  assert.equal(report.divergence, "branch-vs-tree", "2 paths rel the fork point and 0 rel the target must be named");
  assert.deepEqual(report.outOfScope, [], "the empty set is a subset of the allowed set");
  assert.equal(report.twinCount, 8);
  assert.equal(report.unpairedCount, 0);

  const lines = formatMergeDelta(report).join("\n");
  assert.match(lines, /^MERGE-DELTA: ancestry-only$/mu);
  assert.match(lines, /^branch-delta \(2 paths, relative to the merge base\)$/mu, "the branch delta keeps its own label");
  assert.match(lines, /^tree-delta \(0 paths, what the merge brings\)$/mu, "the tree delta is reported as its own measurement");
  assert.match(lines, /^divergence: branch-vs-tree$/mu, "the disagreement is a line of the report, not an inference");
  assert.match(lines, /^\s*- 387519e -> 12765b7$/mu, "the twin table is evidence a reader can re-derive");
});

test("the scope gate is a subset relation, and equality is only one way to satisfy it", () => {
  const strictSubset = classifyMergeDelta(
    scenario({ treeDeltaPaths: ["a.md"], allowedPaths: ["a.md", "b.md"] }),
  );
  assert.equal(strictSubset.verdict, "subset");
  assert.equal(strictSubset.accepted, true);
  assert.equal(strictSubset.exact, false, "a proper subset must not be reported as an exact match");

  const exact = classifyMergeDelta(scenario({ treeDeltaPaths: ["a.md", "b.md"], allowedPaths: ["b.md", "a.md"] }));
  assert.equal(exact.verdict, "subset");
  assert.equal(exact.exact, true, "order in the allowed set is not a fact");
  assert.deepEqual(exact.treeDeltaPaths, ["a.md", "b.md"], "the report sorts, so two runs agree byte for byte");
});

test("a path outside the allowed set is a named drift that says which path", () => {
  const report = classifyMergeDelta(
    scenario({ treeDeltaPaths: ["CONTEXT.md", "src/oops.ts"], allowedPaths: ["CONTEXT.md"] }),
  );
  assert.equal(report.verdict, "scope-drift");
  assert.equal(report.accepted, false);
  assert.deepEqual(report.outOfScope, ["src/oops.ts"], "naming the offender is the whole point of the refusal");
  assert.match(formatMergeDelta(report).join("\n"), /^out-of-scope: src\/oops\.ts$/mu);
});

test("without an allowed set the tool still reports both deltas and gates nothing", () => {
  const report = classifyMergeDelta(scenario({ branchDeltaPaths: ["a.md"], treeDeltaPaths: ["a.md"] }));
  assert.equal(report.verdict, "unscoped");
  assert.equal(report.accepted, true, "no scope was declared, so there is nothing to violate");
  assert.equal(report.divergence, "same");
});

test("an unpaired commit with no tree delta is refused, not accepted", () => {
  // Content that arrived by a different patch keeps `cherry` honest but leaves the
  // merge with nothing to bring: that is a fact a human has to adjudicate, and the
  // one thing the tool must not do is call it "already merged".
  const report = classifyMergeDelta(
    scenario({ branchDeltaPaths: ["a.md"], treeDeltaPaths: [], unpairedCommits: ["aaa1111", "bbb2222"] }),
  );
  assert.equal(report.verdict, "unexplained-empty");
  assert.equal(report.accepted, false);
  assert.match(formatMergeDelta(report).join("\n"), /^unexplained: aaa1111, bbb2222$/mu);
});

test("an empty branch is ancestry-only even though nothing is patch-paired", () => {
  // A branch with no content delta is not a contradiction: there is simply nothing
  // to pair. Refusing here would block the legal "merge an empty branch" case.
  const report = classifyMergeDelta(scenario({ unpairedCommits: ["ccc3333"] }));
  assert.equal(report.verdict, "ancestry-only");
  assert.equal(report.accepted, true);
  assert.equal(report.divergence, "same");
});

test("git cherry and the patch-id table must agree, and a disagreement is named", () => {
  const agree = checkPairing({
    cherryPaired: EIGHT_TWINS.map((entry) => entry.commit),
    cherryUnpaired: [],
    twins: EIGHT_TWINS,
  });
  assert.deepEqual(agree, { ok: true, mismatches: [] });

  const missingTwin = checkPairing({ cherryPaired: ["387519e", "deadbee"], cherryUnpaired: [], twins: EIGHT_TWINS });
  assert.equal(missingTwin.ok, false);
  assert.match(String(missingTwin.mismatches[0]), /deadbee .*patch-equivalent.*no patch-id twin/u);

  const wronglyPaired = checkPairing({ cherryPaired: [], cherryUnpaired: ["387519e"], twins: EIGHT_TWINS });
  assert.equal(wronglyPaired.ok, false);
  assert.match(String(wronglyPaired.mismatches[0]), /387519e .*unpaired.*twin/u);

  const duplicateTwin = checkPairing({
    cherryPaired: ["387519e", "338a611"],
    cherryUnpaired: [],
    twins: [
      { commit: "387519e", twin: "12765b7" },
      { commit: "338a611", twin: "12765b7" },
    ],
  });
  assert.equal(duplicateTwin.ok, false, "one target commit cannot be the twin of two source commits");
  assert.match(String(duplicateTwin.mismatches[0]), /12765b7 .*two source commits/u);
});

test("the runner is wired through package.json and decides with the guarded module", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  assert.match(String(manifest.scripts?.["merge:delta"]), /node scripts\/merge-delta\.mjs/u, "package.json must expose merge:delta");
  assert.equal(existsSync(RUNNER), true, "the npm script names a file that must exist");
  const runner = readFileSync(RUNNER, "utf8");
  assert.match(runner, /classifyMergeDelta/u, "the runner must delegate the decision, not decide inline");
  assert.match(runner, /checkPairing/u, "the runner must refuse a cherry/patch-id disagreement");
  assert.match(runner, /process\.exitCode = 2/u, "a usage error must exit 2 and gate nothing");
  assert.match(runner, /import \{ spawnSync \} from "node:child_process";/u, "the runner spawns with an argument array");
  assert.equal(/\bshell:\s*true/u.test(runner), false, "never let a shell re-parse the arguments");
});

/** A git repo whose branch is already fully present in main as patch twins. */
function git(cwd: string, args: readonly string[], env: Record<string, string> = {}): string {
  const result = spawnSync(
    "git",
    ["-c", "user.name=merge-delta", "-c", "user.email=merge-delta@example.invalid", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8", env: { ...process.env, ...env } },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${String(result.stderr)}`);
  return String(result.stdout);
}

/**
 * Build the #78 shape: a branch whose eight commits already exist on main as
 * patch-equivalent twins.
 *
 * The committer identity is **changed** for the cherry-pick on purpose: with the same
 * author, committer, message, tree and second, git recreates byte-identical commits and
 * the replay fast-forwards instead of twinning — a degenerate fixture that would make
 * every twin assertion here pass for the wrong reason.
 */
function buildTwinnedRepo(): { readonly root: string; readonly base: string } {
  const root = mkdtempSync(join(tmpdir(), "pws-merge-delta-"));
  git(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, "CONTEXT.md"), "context\n");
  mkdirSync(join(root, "docs", "research"), { recursive: true });
  writeFileSync(join(root, "docs", "research", "design.md"), "design\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "base"]);
  const base = git(root, ["rev-parse", "HEAD"]).trim();
  git(root, ["checkout", "-q", "-b", "research"]);
  for (let index = 1; index <= 8; index += 1) {
    const file = index % 2 === 1 ? "CONTEXT.md" : "docs/research/design.md";
    appendFileSync(join(root, file), `commit ${String(index)}\n`);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", `design ${String(index)}`]);
  }
  git(root, ["checkout", "-q", "main"]);
  git(root, ["cherry-pick", `${base}..research`], {
    GIT_COMMITTER_NAME: "merge-delta-twin",
    GIT_COMMITTER_EMAIL: "twin@example.invalid",
    GIT_COMMITTER_DATE: "2001-02-03T04:05:06 +0000",
  });
  return { root, base };
}

function runRunner(cwd: string, args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [RUNNER, ...args], { cwd, encoding: "utf8" });
  return { status: result.status, stdout: String(result.stdout), stderr: String(result.stderr) };
}

test("end to end: a twin-only branch is published as ancestry-only with an 8/8 twin table", () => {
  const { root, base } = buildTwinnedRepo();
  try {
    // The fixture is only meaningful if it really reproduces #78's two measurements,
    // and if the replay actually twinned instead of fast-forwarding onto the originals.
    assert.notEqual(
      git(root, ["rev-parse", "research"]).trim(),
      git(root, ["rev-parse", "main"]).trim(),
      "the replay degenerated into a fast-forward; the twins are not twins",
    );
    assert.equal(git(root, ["rev-list", "--count", "research..main"]).trim(), "8", "main must hold 8 twin commits");
    assert.deepEqual(
      git(root, ["diff", "--name-only", `${base}..research`]).trim().split("\n").sort(),
      ["CONTEXT.md", "docs/research/design.md"],
      "the branch delta relative to the merge base must be the two design paths",
    );
    assert.equal(git(root, ["diff", "--name-only", "main..research"]).trim(), "", "the tree delta must be empty");
    assert.equal(git(root, ["cherry", "-v", "main", "research"]).trim().split("\n").length, 8);
    assert.equal(
      git(root, ["cherry", "main", "research"])
        .trim()
        .split("\n")
        .every((line) => line.startsWith("- ")),
      true,
      "every source commit must be reported patch-equivalent",
    );

    const run = runRunner(root, [
      "--target", "main",
      "--source", "research",
      "--allow", "CONTEXT.md",
      "--allow", "docs/research/design.md",
      "--json",
    ]);
    assert.equal(run.status, 0, `the twin-only publish must be accepted, stderr: ${run.stderr}`);
    const report = JSON.parse(run.stdout) as { verdict: string; accepted: boolean; twinCount: number; treeDeltaPaths: string[] };
    assert.equal(report.verdict, "ancestry-only");
    assert.equal(report.accepted, true);
    assert.equal(report.twinCount, 8, "8/8 twins are the evidence, not a comment");
    assert.deepEqual(report.treeDeltaPaths, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("end to end: a real out-of-scope change on top of the twins is refused with a named path", () => {
  const { root } = buildTwinnedRepo();
  try {
    git(root, ["checkout", "-q", "research"]);
    writeFileSync(join(root, "extra.ts"), "export const extra = 1;\n");
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "sneak a source change in"]);
    assert.deepEqual(
      git(root, ["diff", "--name-only", "main..research"]).trim().split("\n"),
      ["extra.ts"],
      "the sneaked change must live on the branch, not on the target",
    );
    const run = runRunner(root, ["--target", "main", "--source", "research", "--allow", "CONTEXT.md", "--json"]);
    assert.equal(run.status, 1, "a scoped preflight must exit 1 on drift");
    const report = JSON.parse(run.stdout) as { verdict: string; outOfScope: string[] };
    assert.equal(report.verdict, "scope-drift");
    assert.deepEqual(report.outOfScope, ["extra.ts"], "only the sneaked file is outside the allowed set");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("end to end: --allow-none is the empty allowed set, not 'no scope declared'", () => {
  const { root } = buildTwinnedRepo();
  try {
    // Nothing may change, and nothing does: the empty tree delta is the empty subset.
    const clean = runRunner(root, ["--target", "main", "--source", "research", "--allow-none", "--json"]);
    assert.equal(clean.status, 0, `an empty delta satisfies an empty allowed set, stderr: ${clean.stderr}`);
    assert.equal((JSON.parse(clean.stdout) as { verdict: string }).verdict, "ancestry-only");

    // One sneaked path is now outside an allowed set of zero paths.
    git(root, ["checkout", "-q", "research"]);
    writeFileSync(join(root, "sneak.ts"), "export const sneak = 1;\n");
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "sneak"]);
    const drift = runRunner(root, ["--target", "main", "--source", "research", "--allow-none", "--json"]);
    assert.equal(drift.status, 1, "with no path allowed, any change is a drift");
    const report = JSON.parse(drift.stdout) as { verdict: string; outOfScope: string[] };
    assert.equal(report.verdict, "scope-drift");
    assert.deepEqual(report.outOfScope, ["sneak.ts"]);

    // The two spellings mean different gates, so mixing them must not silently pick one.
    const mixed = runRunner(root, ["--target", "main", "--source", "research", "--allow-none", "--allow", "sneak.ts"]);
    assert.equal(mixed.status, 2, "--allow-none and --allow must not be combined");
    assert.match(mixed.stderr, /--allow-none cannot be combined/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("end to end: a conflicted merge is refused by name instead of measured", () => {
  const root = mkdtempSync(join(tmpdir(), "pws-merge-delta-clash-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    writeFileSync(join(root, "CONTEXT.md"), "base\n");
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "base"]);
    git(root, ["checkout", "-q", "-b", "clash"]);
    writeFileSync(join(root, "CONTEXT.md"), "from-branch\n");
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "branch edit"]);
    git(root, ["checkout", "-q", "main"]);
    writeFileSync(join(root, "CONTEXT.md"), "from-main\n");
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "main edit"]);
    const run = runRunner(root, ["--target", "main", "--source", "clash", "--allow", "CONTEXT.md"]);
    assert.equal(run.status, 1, "a conflicted merge has no scope to judge, so it must refuse");
    assert.match(run.stderr, /merge-conflict/u);
    assert.match(run.stderr, /CONTEXT\.md/u, "the refusal must name the conflicted path");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("end to end: a usage error gates nothing and says so with exit 2", () => {
  const run = runRunner(process.cwd(), ["--source", "research"]);
  assert.equal(run.status, 2, "a missing --target cannot be defaulted to anything safe");
  assert.match(run.stderr, /--target/u);
});
