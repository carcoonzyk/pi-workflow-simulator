import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
 * pi-workflow-simulator#95 (S4d, catalog command wave): the only published surface of
 * `src/catalog/index.ts` is `catalogIndexScript` - the exact function the two package
 * scripts call. The assertions below therefore run *that* function in a real child
 * process, so exit code, stdout and stderr are the ones a shell sees rather than the
 * return value of an internal command helper.
 *
 * The last test asks the question the gate actually needs answered about *this*
 * repository: either its index verifies, or there is nothing published to index.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CATALOG_ENTRY = join(ROOT, "src/catalog/index.ts");

interface CommandOutcome {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Run the published entry exactly the way `package.json#scripts.catalog:index|check`
 * does: string dynamic import of the barrel, then `catalogIndexScript(argv, options)`.
 * `process.exitCode` set inside the script is the exit code read here.
 */
function runCatalogIndexScript(argv: readonly string[], packageRoot: string): CommandOutcome {
  const body =
    "const m = await import(" +
    JSON.stringify(CATALOG_ENTRY) +
    "); m.catalogIndexScript(" +
    JSON.stringify(argv) +
    ", { packageRoot: " +
    JSON.stringify(packageRoot) +
    " });";
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", body], {
    encoding: "utf8",
    timeout: 120_000,
  });
  return { exitCode: result.status ?? -1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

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
    const built = runCatalogIndexScript(["build"], fixture.packageRoot);
    assert.equal(built.exitCode, 0, built.stderr);
    assert.match(built.stdout, /catalog\.index\.json/u);
    assert.match(built.stdout, /1 row/u, "the human line counts the rows it wrote");
    assert.equal(existsSync(join(fixture.packageRoot, CATALOG_INDEX_RELATIVE)), true);

    const checked = runCatalogIndexScript(["verify"], fixture.packageRoot);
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
    assert.equal(runCatalogIndexScript(["build"], fixture.packageRoot).exitCode, 0);
    const path = join(fixture.packageRoot, "scenarios/catalog/workflow-closeout/one.scenario.json");
    writeFileSync(path, readFileSync(path, "utf8").replace('"Single draft scenario"', '"edited"'));
    const checked = runCatalogIndexScript(["verify"], fixture.packageRoot);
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
      const result = runCatalogIndexScript(argv, fixture.packageRoot);
      assert.equal(result.exitCode, 2, argv.join(" ") + " must be a usage error, saw " + result.exitCode);
      assert.match(result.stderr, /usage:\s+catalog:index/u);
      assert.equal(result.stdout, "");
    }
    // --help is not a refusal: it prints the usage and exits 0.
    const help = runCatalogIndexScript(["--help"], fixture.packageRoot);
    assert.equal(help.exitCode, 0);
    const usage = help.stdout.trim();
    assert.match(usage, /^usage: catalog:index build {2}\[--root <package-root>\]/u, usage);
    assert.match(usage, /^ {7}catalog:check {5}\[--root <package-root>\]/mu, usage);
    assert.match(usage, /exit codes: 0 index written\/verified, 1 refused \(named issues on stderr\), 2 usage error/u, usage);
  } finally {
    fixture.dispose();
  }
});

test("--root verifies a staged promotion worktree instead of the caller's directory", () => {
  const indexed = publishedFixture();
  const empty = makeV2Fixture();
  try {
    assert.equal(runCatalogIndexScript(["build"], indexed.packageRoot).exitCode, 0);
    // The caller's package root has no index; --root must be the one that is read.
    const staged = runCatalogIndexScript(["verify", "--root", indexed.packageRoot], empty.packageRoot);
    assert.equal(staged.exitCode, 0, staged.stderr);
    const missing = runCatalogIndexScript(["verify"], empty.packageRoot);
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
    assert.equal(runCatalogIndexScript(["build"], fixture.packageRoot).exitCode, 0);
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
