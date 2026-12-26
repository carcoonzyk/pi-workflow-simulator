import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, cli, git, gitOk, makeSourceRepo, readText, sha256, tempDir, REPO_ROOT } from "./test-helpers.mjs";

/**
 * Public-tree adaptation (pi-workflow-simulator#157; decision #156 option (a)).
 *
 * The internal tests are the source of truth for the internal corpus; the public tree
 * differs in exactly three ways the release generator has to absorb:
 *
 * - **A layout**: `scenarios/` ships only `catalog/` (drafts and candidates stay in the
 *   source repository), so the layout assertions are rewritten for the public layout and
 *   `scenarios/README.md` states what does not travel with the tree;
 * - **B census**: the generation step rebuilds the public census with the public tree's own
 *   guard, re-signs `manifest.inputs` / `commandFingerprint` / `baselinePopulation` /
 *   evidence digests from that measurement, and records the pre-release ledger as a
 *   distinct anchor commit on `refs/anchors/pre-release`. The public tests anchor at that
 *   pre-change commit (`PWS_EXPORT_BASELINE_REF` still wins in CI); HEAD is never the
 *   anchor, so a committed ledger growth is compared with a committed copy that predates
 *   the release change (#97);
 * - **C provenance**: the rename pass renames catalog paths and re-pins target digests,
 *   so the frozen projection digest is re-signed and the sorted provenance expectation
 *   is re-ordered, while the frozen authoring fixture keeps its signed bytes.
 *
 * This test builds the real public tree, scans it, checks the census re-sign against the
 * public guard's own modules, runs the affected public tests with the source `node_modules`
 * linked in, and drives a committed unreviewed ledger line through the public entry to show
 * the anchor still has teeth.
 */
const SCRATCH = tempDir("adapt");
const OUT_A = join(SCRATCH, "public-a");
const OUT_B = join(SCRATCH, "public-b");
const ANCHOR_REF = "refs/anchors/pre-release";

after(() => cleanup(SCRATCH));

function build(outDir, repoRoot = REPO_ROOT) {
  return cli("build-public-tree.mjs", ["--repo", repoRoot, "--ref", "HEAD", "--out", outDir, "--json"], { cwd: repoRoot });
}

function built(result) {
  assert.equal(result.status, 0, `build failed: ${result.stderr ?? ""}\n${result.stdout ?? ""}`);
  return JSON.parse(result.stdout);
}

function withLinkedModules(root, fn) {
  const link = join(root, "node_modules");
  symlinkSync(join(REPO_ROOT, "node_modules"), link, "dir");
  try {
    return fn();
  } finally {
    unlinkSync(link);
  }
}

/** The public guard's own modules are the oracle for what the manifest should have signed. */
function manifestOracle(root) {
  const probe = [
    "const fs = await import('node:fs');",
    "const path = await import('node:path');",
    "const manifest = JSON.parse(fs.readFileSync('./config/export-surface/manifest.json', 'utf8'));",
    "const { deriveCommandFingerprint } = await import('./scripts/export-surface/census.mjs');",
    "const { fingerprintInputs } = await import('./scripts/export-surface/fingerprint.mjs');",
    "const { populationOf } = await import('./scripts/export-surface/baseline.mjs');",
    "const inputs = fingerprintInputs({ root: '.', files: Object.keys(manifest.inputs) });",
    "const records = [];",
    "for (const shard of manifest.baselineShards) for (const line of fs.readFileSync(path.join('config/export-surface', shard), 'utf8').split('\\n')) if (line.trim().length > 0) records.push(JSON.parse(line));",
    "process.stdout.write(JSON.stringify({ ok: inputs.ok, inputs: inputs.ok ? inputs.digests : null, commandFingerprint: deriveCommandFingerprint(manifest.issueKinds, manifest.profiles, manifest.censusBuild), population: populationOf(records) }));",
  ].join("\n");
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", probe], { cwd: root, encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, `manifest oracle failed: ${result.stderr ?? ""}`);
  return JSON.parse(result.stdout);
}

function runEntryIn(root, baselineRef) {
  const reportPath = join(root, ".adapt-report.json");
  const result = spawnSync(
    process.execPath,
    ["scripts/check-export-surface.mjs", "--root", root, "--report", reportPath, "--baseline-ref", baselineRef],
    { cwd: root, encoding: "utf8", timeout: 180_000 },
  );
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  rmSync(reportPath, { force: true });
  return { status: result.status, report };
}

test("public tree: deterministic build, clean scan, re-signed census and adapted public tests", () => {
  const first = built(build(OUT_A));
  const second = built(build(OUT_B));
  assert.equal(first.treeSha, second.treeSha, "two runs over the same ref must yield one tree sha");
  assert.equal(first.commitSha, second.commitSha, "fixed identity/date/message must also fix the commit sha");

  const scan = cli("scan-public-tree.mjs", ["--root", OUT_A, "--json"], { cwd: REPO_ROOT });
  assert.equal(scan.status, 0, `${scan.stdout}${scan.stderr}`);
  assert.equal(JSON.parse(scan.stdout).issues.length, 0);

  // A layout: only the catalog directory ships, described by the scenarios README.
  const readme = readText(OUT_A, "scenarios/README.md");
  assert.match(readme, /not part of the public tree/u);
  for (const name of ["scenarios/drafts", "scenarios/candidates"]) assert.ok(readme.includes(name), `README must name ${name}`);
  assert.equal(readText(OUT_A, "test/guards/scenarios-layout.test.ts").includes('const TOP_LEVEL = ["catalog"] as const;'), true);
  assert.equal(readText(OUT_A, "test/guards/no-legacy-scenario-path.test.ts").includes('["catalog"]'), true);
  assert.equal(readText(OUT_A, "test/drafts/wiring-boundary.test.ts").includes("must not track any draft or candidate body"), true);

  // B census: no HEAD self-anchor; a distinct pre-release anchor commit carries the ledger and
  // the release manifest is re-signed from the public tree's own census measurement.
  assert.notEqual(git(OUT_A, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"]).status, 0, "the public tree must not self-anchor origin/main at its release commit");
  assert.equal(gitOk(OUT_A, ["rev-list", "--count", "HEAD"]), "1", "main keeps the single initial release commit");
  const anchorSha = gitOk(OUT_A, ["rev-parse", `${ANCHOR_REF}^{commit}`]);
  assert.notEqual(anchorSha, first.commitSha, "the census anchor must be a distinct pre-release commit");
  assert.equal(first.anchorRef, ANCHOR_REF);
  assert.equal(first.anchorSha, anchorSha);
  assert.ok(gitOk(OUT_A, ["show", `${anchorSha}:config/export-surface/manifest.json`]).length > 0, "the anchor commit carries the pre-release ledger");
  assert.equal(first.census?.status, "re-signed", "the generation step must rebuild and re-sign the public census");
  assert.equal(first.census?.actionable, 0);
  assert.equal(first.census?.baselineCount, 0);
  const manifest = JSON.parse(readText(OUT_A, "config/export-surface/manifest.json"));
  const anchorManifest = JSON.parse(gitOk(OUT_A, ["show", `${anchorSha}:config/export-surface/manifest.json`]));
  assert.notDeepEqual(anchorManifest.inputs, manifest.inputs, "the anchor commit must carry the pre-resign inputs, not the release manifest");
  assert.equal(anchorManifest.inputs["package.json"], sha256(readFileSync(join(REPO_ROOT, "package.json"))), "the anchor commit carries the source-signed input");
  assert.equal(manifest.inputs["package.json"], sha256(readFileSync(join(OUT_A, "package.json"))), "the release manifest re-signs the public package.json bytes");
  assert.notEqual(anchorManifest.inputs["package.json"], manifest.inputs["package.json"]);
  const oracle = manifestOracle(OUT_A);
  assert.equal(oracle.ok, true);
  assert.deepEqual(manifest.inputs, oracle.inputs, "manifest.inputs must be signed from the public tree bytes");
  assert.equal(manifest.commandFingerprint, oracle.commandFingerprint, "commandFingerprint must be re-derived");
  assert.deepEqual(manifest.baselinePopulation, oracle.population, "baselinePopulation must be re-signed from the rebuilt ledger");
  assert.equal(
    manifest.censusChange?.evidence?.[0]?.sha256,
    sha256(readFileSync(join(OUT_A, "config/export-surface/census-change/2026-11-13-c100-census-refreeze.json"))),
    "evidence digests must be signed against the public bytes",
  );
  const buildState = readText(OUT_A, "test/guards/export-surface-build-state.test.ts");
  assert.ok(buildState.includes('const BASE_REF = process.env["PWS_EXPORT_BASELINE_REF"] ?? "refs/anchors/pre-release";'));
  assert.ok(buildState.includes("REPO_ROOT, `${BASE_REF}:${BASE_REF}`"), "the measurement copy must fetch the pre-release anchor like CI's full-history checkout");
  const freeze = readText(OUT_A, "test/guards/export-surface-freeze.test.ts");
  assert.ok(freeze.includes('const ANCHOR_REF = "refs/anchors/pre-release";'));
  const pkg = JSON.parse(readText(OUT_A, "package.json"));
  assert.equal(
    pkg.scripts["check:exports"],
    'node scripts/check-export-surface.mjs --baseline-ref "${PWS_EXPORT_BASELINE_REF:-refs/anchors/pre-release}"',
    "the public check:exports must resolve the pre-release anchor when CI does not export one",
  );
  assert.equal((freeze.match(/env: ANCHOR_ENV, reportPath:/gu) ?? []).length, 5, "every live freeze run anchors at the pre-release baseline");

  // C provenance: frozen authoring bytes stay frozen; the projection digest is re-signed.
  const sourceFixture = readFileSync(join(REPO_ROOT, "test/scenario/fixtures/wayfinder-loop.authoring-6dd0d016.js"));
  const publicFixture = readFileSync(join(OUT_A, "test/scenario/fixtures/wayfinder-loop.authoring-6dd0d016.js"));
  assert.deepEqual(publicFixture, sourceFixture, "the frozen authoring fixture must keep its authoring-time bytes");
  assert.equal(sha256(publicFixture).startsWith("6dd0d016"), true);
  assert.equal(readText(OUT_A, "test/docs/ledger-carrier-axis.test.ts").includes("d4565d11b75ec554a4fd5ae62f4ec083e3bec5ce23a33430f8eb60e569a6493d"), false, "the public projection digest must be re-signed for the renamed tree");

  const affected = [
    "test/guards/scenarios-layout.test.ts",
    "test/guards/no-legacy-scenario-path.test.ts",
    "test/drafts/wiring-boundary.test.ts",
    "test/docs/ledger-carrier-axis.test.ts",
    "test/scenario/r14-r15-pack-contract.test.ts",
    "test/scenario/r9-r13-pack-provenance.test.ts",
  ];
  // A nested `node --test` inherits NODE_TEST_CONTEXT from this runner and would delegate
  // instead of executing the files; scrub it so the affected public suite really runs.
  const env = { ...process.env };
  delete env["NODE_TEST_CONTEXT"];
  const run = withLinkedModules(OUT_A, () =>
    spawnSync(process.execPath, ["--test", "--test-timeout=120000", ...affected], {
      cwd: OUT_A,
      encoding: "utf8",
      timeout: 180_000,
      env,
    }),
  );
  assert.equal(run.status, 0, `the adapted public tests must pass:\n${run.stdout ?? ""}\n${run.stderr ?? ""}`);
  const passed = /ℹ pass (\d+)/u.exec(run.stdout ?? "");
  assert.ok(passed !== null && Number(passed[1]) >= 30, `the affected suite must really run (saw ${run.stdout ?? ""})`);
});

test("negative control: the pre-release anchor refuses a committed unreviewed ledger line that a HEAD self-anchor hides", () => {
  const copy = join(SCRATCH, "teeth");
  cpSync(OUT_A, copy, { recursive: true });
  const identity = "exports:src/predicates/digest.ts#unreviewedLedgerLine";
  const record = { identity, classification: "actionable", profiles: ["default"], owner: "nobody", reason: "unreviewed line in the negative control" };
  writeFileSync(join(copy, "config/export-surface/baseline/01-src-scenario.jsonl"), `${JSON.stringify(record)}\n`);
  const manifestFile = join(copy, "config/export-surface/manifest.json");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  manifest.baselinePopulation = { count: 1, digest: sha256(`${identity}|actionable|default|nobody`) };
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  gitOk(copy, ["add", "-A", "-f"]);
  gitOk(copy, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "fixture: append an unreviewed ledger line and re-sign"], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.com",
      GIT_COMMITTER_NAME: "fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.com",
      GIT_AUTHOR_DATE: "2025-01-02T03:04:05+00:00",
      GIT_COMMITTER_DATE: "2025-01-02T03:04:05+00:00",
    },
  });
  const anchorSha = gitOk(copy, ["rev-parse", ANCHOR_REF]);
  assert.notEqual(anchorSha, gitOk(copy, ["rev-parse", "HEAD"]), "the fixture commit must sit above the pre-release anchor");
  symlinkSync(join(REPO_ROOT, "node_modules"), join(copy, "node_modules"), "dir");
  try {
    const anchored = runEntryIn(copy, ANCHOR_REF);
    assert.equal(anchored.status, 1, "an unreviewed committed ledger line must be refused");
    const mutated = anchored.report.diagnostics.filter((item) => item.code === "BASELINE_MUTATED");
    assert.equal(mutated.length, 1, `expected exactly one BASELINE_MUTATED, got ${anchored.report.diagnostics.map((item) => item.code).join(",")}`);
    assert.equal(mutated[0]?.identity, identity);
    assert.equal(mutated[0]?.ref, anchorSha, "the diagnostic must name the pre-release anchor commit that refused it");

    // Control: pointing the anchor at HEAD reproduces the self-comparison this lane removed -
    // the committed line is already in `git show HEAD:...`, so the ratchet sees no growth.
    gitOk(copy, ["update-ref", ANCHOR_REF, "HEAD"]);
    const self = runEntryIn(copy, ANCHOR_REF);
    assert.equal(
      self.report.diagnostics.some((item) => item.code === "BASELINE_MUTATED"),
      false,
      "a HEAD self-anchor cannot see the committed growth",
    );
  } finally {
    unlinkSync(join(copy, "node_modules"));
    rmSync(copy, { recursive: true, force: true });
  }
});

test("named refusal: a source ledger that disagrees with its own census inputs stops the build before re-signing", () => {
  const source = makeSourceRepo();
  try {
    const manifest = {
      schemaVersion: 1,
      inputs: { "README.md": "0".repeat(64) },
      baselineShards: [],
      baselinePopulation: { count: 0, digest: sha256("") },
    };
    writeFileSync(join(source.dir, "config/export-surface/manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    gitOk(source.dir, ["add", "-A", "-f"]);
    gitOk(source.dir, ["commit", "-q", "-m", "fixture ledger"], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.com",
        GIT_COMMITTER_NAME: "fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.com",
        GIT_AUTHOR_DATE: "2025-01-02T03:04:05+00:00",
        GIT_COMMITTER_DATE: "2025-01-02T03:04:05+00:00",
      },
    });
    const result = build(join(tempDir("census-drift-out"), "repo"), source.dir);
    assert.notEqual(result.status, 0, "a drifted source ledger must refuse the build");
    assert.match(`${result.stdout}${result.stderr}`, /source-census-input-drift/);
  } finally {
    cleanup(source.dir);
  }
});

test("named refusal: a drifted adaptation anchor stops the build instead of shipping a stale assertion", () => {
  const source = tempDir("adapt-drift");
  try {
    mkdirSync(join(source, "test", "guards"), { recursive: true });
    writeFileSync(join(source, "test/guards/scenarios-layout.test.ts"), 'const TOP_LEVEL = ["some-other-layout"] as const;\n');
    writeFileSync(join(source, "README.md"), "# Fixture\n");
    gitOk(source, ["init", "-q", "-b", "main"]);
    gitOk(source, ["add", "-A", "-f"]);
    gitOk(source, ["commit", "-q", "-m", "fixture"], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.com",
        GIT_COMMITTER_NAME: "fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.com",
        GIT_AUTHOR_DATE: "2025-01-02T03:04:05+00:00",
        GIT_COMMITTER_DATE: "2025-01-02T03:04:05+00:00",
      },
    });
    const result = build(join(tempDir("adapt-drift-out"), "repo"), source);
    assert.notEqual(result.status, 0, "a drifted anchor must refuse the build");
    assert.match(`${result.stdout}${result.stderr}`, /adapt-anchor-missing/);
  } finally {
    cleanup(source);
  }
});

test("sync-mirror: a first push carries the pre-release anchor ref alongside main", () => {
  const remote = join(tempDir("sync-anchor-remote"), "repo.git");
  mkdirSync(remote, { recursive: true });
  gitOk(remote, ["init", "-q", "--bare"]);
  const fresh = join(tempDir("sync-anchor-clone"), "repo");
  try {
    const headSha = gitOk(OUT_A, ["rev-parse", "HEAD"]);
    const anchorSha = gitOk(OUT_A, ["rev-parse", `${ANCHOR_REF}^{commit}`]);
    const result = cli("sync-mirror.mjs", ["--repo", OUT_A, "--remote", remote, "--branch", "main"]);
    assert.equal(result.status, 0, `${result.stdout ?? ""}${result.stderr ?? ""}`);
    assert.equal(gitOk(remote, ["rev-parse", "refs/heads/main"]), headSha);
    assert.equal(gitOk(remote, ["rev-parse", ANCHOR_REF]), anchorSha, "the remote must carry the pre-release baseline anchor");

    gitOk(SCRATCH, ["clone", "-q", remote, fresh]);
    assert.notEqual(
      git(fresh, ["rev-parse", "--verify", "--quiet", `${ANCHOR_REF}^{commit}`]).status,
      0,
      "a fresh clone only has main, so the custom anchor ref is not present yet",
    );
    gitOk(fresh, ["fetch", "-q", "origin", "+refs/anchors/*:refs/anchors/*"]);
    assert.equal(gitOk(fresh, ["rev-parse", `${ANCHOR_REF}^{commit}`]), anchorSha, "the deep fetch must materialise the pre-release anchor");
  } finally {
    cleanup(remote, fresh);
  }
});

test("sync-mirror: an up-to-date main still pushes a missing pre-release anchor ref", () => {
  const remote = join(tempDir("sync-anchor-repair-remote"), "repo.git");
  mkdirSync(remote, { recursive: true });
  gitOk(remote, ["init", "-q", "--bare"]);
  try {
    const headSha = gitOk(OUT_A, ["rev-parse", "HEAD"]);
    const anchorSha = gitOk(OUT_A, ["rev-parse", `${ANCHOR_REF}^{commit}`]);
    gitOk(OUT_A, ["push", "-q", remote, "HEAD:refs/heads/main"]);
    assert.notEqual(git(remote, ["rev-parse", "--verify", "--quiet", ANCHOR_REF]).status, 0, "the fixture remote must start without the anchor ref");

    const result = cli("sync-mirror.mjs", ["--repo", OUT_A, "--remote", remote, "--branch", "main"]);
    assert.equal(result.status, 0, `${result.stdout ?? ""}${result.stderr ?? ""}`);
    assert.match(`${result.stdout ?? ""}${result.stderr ?? ""}`, /anchor-pushed/u, "the action must report the anchor repair, not a no-op");
    assert.equal(gitOk(remote, ["rev-parse", "refs/heads/main"]), headSha, "repairing the anchor must not move main");
    assert.equal(gitOk(remote, ["rev-parse", ANCHOR_REF]), anchorSha);
  } finally {
    cleanup(remote);
  }
});

test("first release: a fresh clone fetches the pushed anchor and the deep guard passes", () => {
  const remote = join(tempDir("first-release-remote"), "repo.git");
  const fresh = join(tempDir("first-release-clone"), "repo");
  const reportPath = join(SCRATCH, "first-release-report.json");
  mkdirSync(remote, { recursive: true });
  gitOk(remote, ["init", "-q", "--bare"]);
  try {
    const push = cli("sync-mirror.mjs", ["--repo", OUT_A, "--remote", remote, "--branch", "main"]);
    assert.equal(push.status, 0, `${push.stdout ?? ""}${push.stderr ?? ""}`);
    gitOk(SCRATCH, ["clone", "-q", remote, fresh]);
    assert.notEqual(
      git(fresh, ["rev-parse", "--verify", "--quiet", `${ANCHOR_REF}^{commit}`]).status,
      0,
      "a fresh clone must not have the anchor ref until the deep job fetches it",
    );
    gitOk(fresh, ["fetch", "-q", "origin", "+refs/anchors/*:refs/anchors/*"]);
    const anchorSha = gitOk(fresh, ["rev-parse", `${ANCHOR_REF}^{commit}`]);
    assert.equal(
      anchorSha,
      gitOk(OUT_A, ["rev-parse", `${ANCHOR_REF}^{commit}`]),
      "the fetched anchor must be the generated pre-release baseline",
    );

    const result = withLinkedModules(fresh, () =>
      spawnSync(
        process.execPath,
        ["scripts/check-export-surface.mjs", "--baseline-ref", ANCHOR_REF, "--root", fresh, "--report", reportPath],
        { cwd: fresh, encoding: "utf8", timeout: 180_000 },
      ),
    );
    assert.equal(
      result.status,
      0,
      `the first-release deep guard must pass anchored at the pre-release baseline:\n${result.stdout ?? ""}\n${result.stderr ?? ""}`,
    );
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assert.equal(report.registry.baseline?.anchor?.status, "ok");
    assert.equal(report.registry.baseline?.anchor?.ref, anchorSha, "the guard must compare against the fetched pre-release anchor");
    assert.equal(report.registry.baseline?.anchor?.resolvedBy, "explicit");
    assert.deepEqual(report.diagnostics.filter((item) => item.code.startsWith("BASELINE_")), []);
  } finally {
    rmSync(reportPath, { force: true });
    cleanup(remote, fresh);
  }
});

test("sync-mirror: --force-with-lease replaces a regenerated release together with its anchor ref", () => {
  const remote = join(tempDir("sync-anchor-force-remote"), "repo.git");
  const copy = join(tempDir("sync-anchor-force-local"), "repo");
  mkdirSync(remote, { recursive: true });
  gitOk(remote, ["init", "-q", "--bare"]);
  try {
    const first = cli("sync-mirror.mjs", ["--repo", OUT_A, "--remote", remote, "--branch", "main"]);
    assert.equal(first.status, 0, `${first.stdout ?? ""}${first.stderr ?? ""}`);
    const oldAnchor = gitOk(remote, ["rev-parse", ANCHOR_REF]);

    cpSync(OUT_A, copy, { recursive: true });
    gitOk(copy, ["checkout", "-q", "--orphan", "regenerated"]);
    writeFileSync(join(copy, "README.md"), "# regenerated public release\n");
    const commitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "carcoonzyk",
      GIT_AUTHOR_EMAIL: "carcoonzyk@users.noreply.github.com",
      GIT_COMMITTER_NAME: "carcoonzyk",
      GIT_COMMITTER_EMAIL: "carcoonzyk@users.noreply.github.com",
    };
    gitOk(copy, ["add", "-A", "-f"]);
    gitOk(copy, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "Initial public release"], { env: commitEnv });
    gitOk(copy, ["branch", "-M", "main"]);
    const tree = gitOk(copy, ["rev-parse", "HEAD^{tree}"]);
    const newAnchor = gitOk(copy, ["commit-tree", tree, "-m", "Pre-release census baseline"], { env: commitEnv });
    gitOk(copy, ["update-ref", ANCHOR_REF, newAnchor]);

    const refused = cli("sync-mirror.mjs", ["--repo", copy, "--remote", remote, "--branch", "main"]);
    assert.equal(refused.status, 1, "a regenerated release still needs explicit --force-with-lease");
    assert.match(`${refused.stdout ?? ""}${refused.stderr ?? ""}`, /force-push-refused/u);

    const allowed = cli("sync-mirror.mjs", ["--repo", copy, "--remote", remote, "--branch", "main", "--force-with-lease"]);
    assert.equal(allowed.status, 0, `${allowed.stdout ?? ""}${allowed.stderr ?? ""}`);
    assert.equal(gitOk(remote, ["rev-parse", "refs/heads/main"]), gitOk(copy, ["rev-parse", "HEAD"]));
    assert.equal(gitOk(remote, ["rev-parse", ANCHOR_REF]), newAnchor);
    assert.notEqual(newAnchor, oldAnchor, "the fixture must replace the anchor with a new commit");
  } finally {
    cleanup(remote, copy);
  }
});
