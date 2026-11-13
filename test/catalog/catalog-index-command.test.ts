import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_INDEX_USAGE, runCatalogIndexCommand } from "../../src/catalog/index.ts";
import { catalogDocuments } from "../../src/catalog/documents.ts";
import { verifyCatalogIndex } from "../../src/catalog/integrity.ts";
import { CATALOG_INDEX_RELATIVE, catalogEvidence, makeV2Fixture, type V2Fixture } from "../report/v2-fixtures.ts";

/**
 * The two real commands an author runs (lane B4, ticket #59).
 *
 * `npm run catalog:index` regenerates the index from the published bytes and
 * `npm run catalog:check` proves the committed index still describes them. Both go
 * through the same functions the gate uses, so "the command passed" and "the test
 * passed" cannot mean two different things. Exit codes are the contract: 0 wrote or
 * verified, 1 refused with named issues, 2 the call itself was wrong.
 *
 * The last test asks the question the gate actually needs answered about *this*
 * repository: either its index verifies, or there is nothing published to index.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

function publishedFixture(): V2Fixture {
  const fixture = makeV2Fixture();
  fixture.writeCatalog("workflow-closeout/one.scenario.json", { ...fixture.base.single(), ...catalogEvidence() });
  return fixture;
}

function lines(text: string): readonly string[] {
  return text.split("\n").filter((line) => line !== "");
}

test("build then check are two real commands, and both say what they did", () => {
  const fixture = publishedFixture();
  try {
    const built = runCatalogIndexCommand(["build"], { packageRoot: fixture.packageRoot });
    assert.equal(built.exitCode, 0, built.stderr);
    assert.match(built.stdout, /catalog\.index\.json/u);
    assert.match(built.stdout, /1 row/u, "the human line counts the rows it wrote");
    assert.equal(existsSync(join(fixture.packageRoot, CATALOG_INDEX_RELATIVE)), true);

    const checked = runCatalogIndexCommand(["verify"], { packageRoot: fixture.packageRoot });
    assert.equal(checked.exitCode, 0, checked.stderr);
    assert.match(checked.stdout, /1 row/u);
    assert.match(checked.stdout, /1 document/u);
    assert.equal(checked.stderr, "");
  } finally {
    fixture.dispose();
  }
});

test("a refusal is exit 1 with the named issue on stderr", () => {
  const fixture = publishedFixture();
  try {
    assert.equal(runCatalogIndexCommand(["build"], { packageRoot: fixture.packageRoot }).exitCode, 0);
    const path = join(fixture.packageRoot, "scenarios/catalog/workflow-closeout/one.scenario.json");
    writeFileSync(path, readFileSync(path, "utf8").replace('"Single draft scenario"', '"edited"'));
    const checked = runCatalogIndexCommand(["verify"], { packageRoot: fixture.packageRoot });
    assert.equal(checked.exitCode, 1);
    assert.equal(checked.stdout, "", "a refusal writes nothing to stdout: the outcome is the exit code");
    assert.match(checked.stderr, /invalid-value/u, "the refusal names the issue code");
    assert.match(checked.stderr, /sha256/u, "the refusal names the broken rule");
    assert.ok(lines(checked.stderr).some((line) => line.startsWith("- invalid-value")), "one line per issue: " + checked.stderr);
  } finally {
    fixture.dispose();
  }
});

test("a wrong call is exit 2 with the usage text", () => {
  const fixture = publishedFixture();
  try {
    for (const argv of [[], ["frobnicate"], ["verify", "--root"], ["verify", "--root", "a", "--root", "b"]]) {
      const result = runCatalogIndexCommand(argv, { packageRoot: fixture.packageRoot });
      assert.equal(result.exitCode, 2, argv.join(" ") + " must be a usage error, saw " + result.exitCode);
      assert.match(result.stderr, /usage:\s+catalog:index/u);
      assert.equal(result.stdout, "");
    }
    // --help is not a refusal.
    const help = runCatalogIndexCommand(["--help"], { packageRoot: fixture.packageRoot });
    assert.equal(help.exitCode, 0);
    assert.equal(help.stdout.trim(), CATALOG_INDEX_USAGE);
  } finally {
    fixture.dispose();
  }
});

test("--root verifies a staged promotion worktree instead of the caller's directory", () => {
  const indexed = publishedFixture();
  const empty = makeV2Fixture();
  try {
    assert.equal(runCatalogIndexCommand(["build"], { packageRoot: indexed.packageRoot }).exitCode, 0);
    // The caller's package root has no index; --root must be the one that is read.
    const staged = runCatalogIndexCommand(["verify", "--root", indexed.packageRoot], { packageRoot: empty.packageRoot });
    assert.equal(staged.exitCode, 0, staged.stderr);
    const missing = runCatalogIndexCommand(["verify"], { packageRoot: empty.packageRoot });
    assert.equal(missing.exitCode, 1);
    assert.match(missing.stderr, /unreadable-source/u);
  } finally {
    indexed.dispose();
    empty.dispose();
  }
});

test("this repository is either fully indexed or has nothing published to index", () => {
  const repo = verifyCatalogIndex({ packageRoot: ROOT });
  if (repo.ok) {
    assert.ok(repo.rows >= repo.documents, "every document carries at least one row");
    return;
  }
  // The only acceptable non-indexed state is an empty catalog: a published document
  // without an index is unaddressable, so it must never exist in silence.
  assert.deepEqual(repo.issues.map((issue) => issue.code), ["unreadable-source"], JSON.stringify(repo.issues));
  assert.match(repo.issues[0]?.message ?? "", /catalog\.index\.json/u);
  const catalogRoot = join(ROOT, "scenarios/catalog");
  const documents = existsSync(catalogRoot) ? catalogDocuments(catalogRoot) : [];
  assert.deepEqual(documents, [], "a published catalog document with no index cannot be resolved by catalogId");
});

test("the npm script wiring runs the same command: npm run catalog:check on a staged root", () => {
  const fixture = publishedFixture();
  try {
    assert.equal(runCatalogIndexCommand(["build"], { packageRoot: fixture.packageRoot }).exitCode, 0);
    const good = spawnSync("npm", ["run", "catalog:check", "--", "--root", fixture.packageRoot], { cwd: ROOT, encoding: "utf8", timeout: 180_000 });
    assert.equal(good.status, 0, "npm run catalog:check failed: " + (good.stderr ?? "") + (good.stdout ?? ""));
    const path = join(fixture.packageRoot, "scenarios/catalog/workflow-closeout/one.scenario.json");
    writeFileSync(path, readFileSync(path, "utf8").replace('"Single draft scenario"', '"edited"'));
    const bad = spawnSync("npm", ["run", "catalog:check", "--", "--root", fixture.packageRoot], { cwd: ROOT, encoding: "utf8", timeout: 180_000 });
    assert.equal(bad.status, 1, "a stale index must fail the script: " + (bad.stderr ?? "") + (bad.stdout ?? ""));
  } finally {
    fixture.dispose();
  }
});
