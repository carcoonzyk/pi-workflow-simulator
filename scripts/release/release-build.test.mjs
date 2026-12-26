import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  cleanup,
  cli,
  git,
  gitOk,
  makeSourceRepo,
  readJson,
  readText,
  sha256,
  tempDir,
} from "./test-helpers.mjs";

function buildJson(result) {
  assert.equal(result.status, 0, `build failed: ${result.stderr ?? ""}\n${result.stdout ?? ""}`);
  return JSON.parse(result.stdout);
}

test("build-public-tree: deterministic tree, exclusions, sanitisation, rename and digests", () => {
  const source = makeSourceRepo();
  const outA = join(tempDir("public-a"), "repo");
  const outB = join(tempDir("public-b"), "repo");
  try {
    const first = buildJson(
      cli("build-public-tree.mjs", ["--ref", "HEAD", "--out", outA, "--json"], { cwd: source.dir }),
    );
    const second = buildJson(
      cli("build-public-tree.mjs", ["--ref", "HEAD", "--out", outB, "--json"], { cwd: source.dir }),
    );
    assert.equal(first.treeSha, second.treeSha, "two runs over the same ref must yield one tree sha");
    assert.equal(first.commitSha, second.commitSha, "fixed identity/date/message must also fix the commit sha");
    assert.equal(gitOk(outA, ["rev-parse", "HEAD^{tree}"]), first.treeSha);

    // Exclusions + public ignore rules.
    assert.equal(existsSync(join(outA, "scripts/release")), false, "scripts/release must not enter the public tree");
    assert.equal(existsSync(join(outA, "scenarios/drafts")), false, "drafts must not enter the public tree");
    assert.equal(existsSync(join(outA, "scenarios/candidates")), false, "candidates must not enter the public tree");
    const ignore = readText(outA, ".gitignore");
    for (const line of ["scenarios/drafts/", "scenarios/candidates/", "scripts/release/"]) {
      assert.match(ignore, new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    }
    assert.match(ignore, /^node_modules\/$/m, "existing ignore rules must survive");

    // Commit metadata.
    const meta = gitOk(outA, ["log", "-1", "--format=%an%n%ae%n%cn%n%ce%n%s%n%cI"]).split("\n");
    assert.deepEqual(meta.slice(0, 5), [
      "carcoonzyk",
      "carcoonzyk@users.noreply.github.com",
      "carcoonzyk",
      "carcoonzyk@users.noreply.github.com",
      "Initial public release",
    ]);
    assert.equal(meta[5], gitOk(source.dir, ["log", "-1", "--format=%cI"]), "commit date must come from the source commit");

    // Sanitisation + whitelist.
    const readme = readText(outA, "README.md");
    assert.ok(readme.includes("/absolute/project/Workspace/demo"));
    assert.ok(!readme.includes("/absolute/project"));
    assert.ok(!readme.includes("example.com"));
    assert.ok(readme.includes("https://example.com/pi-workflow-simulator/issues/120"));
    assert.ok(readme.includes("pi-workflow-simulator#37"), "issue references must survive as plain text");
    assert.match(readText(outA, "LICENSE"), /carcoonzyk/);
    const exceptions = readJson(outA, "config/export-surface/exceptions.json");
    assert.equal(exceptions.entries[0].owner, "carcoonzyk", "owner field is whitelisted");
    assert.ok(exceptions.entries[0].reason.includes("/absolute/project/private"));

    // Rename + digest recalculation.
    assert.equal(existsSync(join(outA, "scenarios/catalog/round-loop-gating/loop.pack.json")), false);
    assert.equal(existsSync(join(outA, "scenarios/catalog/round-loop-gating/loop.pack.json")), true);
    assert.equal(existsSync(join(outA, "scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js")), true);
    const targetBytes = readFileSync(join(outA, "scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js"));
    const targetSha = sha256(targetBytes);
    const pack = readJson(outA, "scenarios/catalog/round-loop-gating/loop.pack.json");
    assert.equal(pack.meta.carrier, "loop");
    assert.equal(pack.target.path, "scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js");
    assert.equal(pack.target.sha256, targetSha);
    const witnessPath = "scenarios/catalog/round-loop-gating/witnesses/loop-mut-clean-pass.scenario.json";
    const witness = readJson(outA, witnessPath);
    assert.equal(witness.meta.name, "loop-mut-clean-pass");
    assert.equal(witness.target.sha256, targetSha);
    const teeth = readJson(outA, "scenarios/catalog/round-loop-gating/teeth/loop-mut-clean-pass.json");
    assert.equal(teeth.reference, "round-loop-gating/loop-mut-clean-pass");
    assert.equal(teeth.witnessPath, witnessPath);
    assert.equal(teeth.witnessSha256, sha256(readFileSync(join(outA, witnessPath))));
    const provenance = readJson(outA, "scenarios/catalog/round-loop-gating/provenance/loop.json");
    assert.equal(provenance.carrier, "loop");
    assert.deepEqual(provenance.documents, ["scenarios/catalog/round-loop-gating/loop.pack.json"]);
    assert.equal(provenance.target.path, "scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js");
    assert.equal(provenance.target.sha256, targetSha);
    assert.equal(provenance.authoring.sha256, targetSha, "an equal authoring digest follows the re-pinned target");

    const index = readJson(outA, "scenarios/catalog/catalog.index.json");
    assert.equal(index.scenarios.length, 2, "the pack case and the witness scenario are both catalog documents");
    assert.deepEqual(
      index.scenarios.find((row) => row.path.endsWith(".pack.json")),
      {
        reference: "round-loop-gating/loop",
        path: "scenarios/catalog/round-loop-gating/loop.pack.json",
        sha256: sha256(readFileSync(join(outA, "scenarios/catalog/round-loop-gating/loop.pack.json"))),
        case: "clean-pass",
      },
    );
    assert.deepEqual(
      index.scenarios.find((row) => row.reference.endsWith("/loop-mut-clean-pass")),
      {
        reference: "round-loop-gating/loop-mut-clean-pass",
        path: "scenarios/catalog/round-loop-gating/witnesses/loop-mut-clean-pass.scenario.json",
        sha256: sha256(readFileSync(join(outA, "scenarios/catalog/round-loop-gating/witnesses/loop-mut-clean-pass.scenario.json"))),
        case: "loop-mut-clean-pass",
      },
    );

    // Extra path mapping outside the catalog.
    assert.equal(existsSync(join(outA, "test/scenario/late-r14-legs.ts")), true);
    assert.equal(existsSync(join(outA, "test/scenario/late-r14-legs.test.ts")), true);
    assert.match(readText(outA, "test/scenario/late-r14-legs.test.ts"), /\.\/late-r14-legs\.ts/);

    const scan = cli("scan-public-tree.mjs", ["--root", outA, "--json"]);
    assert.equal(scan.status, 0, `scan must pass on the generated tree: ${scan.stderr ?? ""}`);
    assert.equal(JSON.parse(scan.stdout).issues.length, 0);
  } finally {
    cleanup(source.dir, outA, outB);
  }
});

test("branch mode: --ref <branch> reads that branch and names the public branch", () => {
  const source = makeSourceRepo();
  const out = join(tempDir("public-branch"), "repo");
  try {
    gitOk(source.dir, ["checkout", "-q", "-b", "lane/feature"]);
    writeFileSync(join(source.dir, "README.md"), "# Branch feature\n");
    gitOk(source.dir, ["add", "-A", "-f"]);
    gitOk(source.dir, ["commit", "-q", "-m", "branch feature"], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.com",
        GIT_COMMITTER_NAME: "fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.com",
        GIT_AUTHOR_DATE: "2025-03-04T05:06:07+00:00",
        GIT_COMMITTER_DATE: "2025-03-04T05:06:07+00:00",
      },
    });
    const built = buildJson(
      cli("build-public-tree.mjs", ["--ref", "lane/feature", "--out", out, "--json"], { cwd: source.dir }),
    );
    assert.equal(built.branch, "lane/feature");
    assert.equal(gitOk(out, ["rev-parse", "--abbrev-ref", "HEAD"]), "lane/feature");
    assert.match(readText(out, "README.md"), /Branch feature/);
  } finally {
    cleanup(source.dir, out);
  }
});

test("named refusals: invalid ref and ambiguous rename map", () => {
  const source = makeSourceRepo();
  const out = join(tempDir("public-bad"), "repo");
  const badMap = join(tempDir("map"), "bad-map.json");
  try {
    const badRef = cli("build-public-tree.mjs", ["--ref", "refs/heads/nope", "--out", out], { cwd: source.dir });
    assert.notEqual(badRef.status, 0);
    assert.match(`${badRef.stdout}${badRef.stderr}`, /git-ref-invalid/);

    writeFileSync(
      badMap,
      `${JSON.stringify(
        {
          schemaVersion: 1,
          entries: [
            { kind: "identifier", from: "loop", to: "same-name" },
            { kind: "identifier", from: "loop-resume-rounds", to: "same-name" },
          ],
        },
        null,
        2,
      )}\n`,
    );
    const conflict = cli(
      "build-public-tree.mjs",
      ["--ref", "HEAD", "--out", out, "--map", badMap],
      { cwd: source.dir },
    );
    assert.notEqual(conflict.status, 0);
    assert.match(`${conflict.stdout}${conflict.stderr}`, /rename-map-conflict/);
    assert.equal(existsSync(join(out, ".git")), false, "a refused build must not leave a public repo");
  } finally {
    cleanup(source.dir, out, badMap.replace(/\/bad-map\.json$/, ""));
  }
});
