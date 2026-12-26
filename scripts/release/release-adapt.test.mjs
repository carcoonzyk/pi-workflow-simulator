import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, cli, gitOk, readText, tempDir, REPO_ROOT } from "./test-helpers.mjs";

/**
 * Public-tree adaptation (pi-workflow-simulator#157; decision #156 option (a)).
 *
 * The internal tests are the source of truth for the internal corpus; the public tree
 * differs in exactly three ways the release generator has to absorb:
 *
 * - **A layout**: `scenarios/` ships only `catalog/` (drafts and candidates stay in the
 *   source repository), so the layout assertions are rewritten for the public layout and
 *   `scenarios/README.md` states what does not travel with the tree;
 * - **B census**: the export-surface guard needs a commit it can anchor the ledger at,
 *   so the public repository carries its `origin/main` tracking ref and the build-state
 *   test anchors at the measurement copy's own branch instead of a source-history commit;
 * - **C provenance**: the rename pass renames catalog paths and re-pins target digests,
 *   so the frozen projection digest is re-signed and the sorted provenance expectation
 *   is re-ordered, while the frozen authoring fixture keeps its signed bytes.
 *
 * This test builds the real public tree, scans it, and runs the affected public tests
 * with the source `node_modules` linked in (no `npm ci` needed for the assertion subset).
 */
const SCRATCH = tempDir("adapt");
const OUT_A = join(SCRATCH, "public-a");
const OUT_B = join(SCRATCH, "public-b");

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

test("public tree: deterministic build, clean scan and adapted public tests", () => {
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

  // B census: the public repository has an anchor its own history can resolve.
  assert.equal(gitOk(OUT_A, ["rev-parse", "refs/remotes/origin/main"]), first.commitSha, "the generated repository must carry origin/main at its commit");
  assert.equal(OUT_A && readText(OUT_A, "test/guards/export-surface-build-state.test.ts").includes('const BASE_REF = "refs/heads/measurement";'), true);

  // C provenance: frozen authoring bytes stay frozen; the projection digest is re-signed.
  const sourceFixture = readFileSync(join(REPO_ROOT, "test/scenario/fixtures/wayfinder-loop.authoring-6dd0d016.js"));
  const publicFixture = readFileSync(join(OUT_A, "test/scenario/fixtures/wayfinder-loop.authoring-6dd0d016.js"));
  assert.deepEqual(publicFixture, sourceFixture, "the frozen authoring fixture must keep its authoring-time bytes");
  assert.equal(createHash("sha256").update(publicFixture).digest("hex").startsWith("6dd0d016"), true);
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
