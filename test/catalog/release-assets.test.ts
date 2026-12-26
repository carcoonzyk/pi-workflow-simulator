import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * What a release of this package contains (delivery contract #45 section 3; lane B4,
 * ticket #59).
 *
 * `files` in package.json is a claim; `npm pack --dry-run --json` is the fact. Two
 * measurements per direction:
 *
 * - the real tree: whatever the build produced and the schemas declare ships, and
 *   no draft, candidate, artifact, scratch file, test, source or legacy TS scenario
 *   does;
 * - a **staged** tree built from this very manifest: the published catalog
 *   directory ships when it has content. Without that second measurement the
 *   catalog half of the positive list would be vacuous today (the catalog is empty
 *   until the migration lane populates it), and a manifest that quietly dropped
 *   "scenarios/catalog" would still look green.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const STAGING_ROOT = process.env["PWS_TEST_TMP"] ?? "/mnt/tmp/pws-tests";

interface PackJson {
  readonly files: readonly { readonly path: string }[];
}

function packPaths(cwd: string): readonly string[] {
  const result = spawnSync("npm", ["pack", "--dry-run", "--json"], { cwd, encoding: "utf8", timeout: 180_000 });
  assert.equal(result.status, 0, `npm pack failed in ${cwd}: ${result.stderr ?? ""}`);
  const raw = result.stdout ?? "";
  const start = raw.indexOf("[");
  assert.notEqual(start, -1, "npm pack --dry-run --json must print a JSON array");
  const parsed = JSON.parse(raw.slice(start)) as readonly PackJson[];
  const first = parsed[0];
  assert.ok(first !== undefined);
  return first.files.map((entry) => entry.path);
}

function filesUnder(directory: string): readonly string[] {
  try {
    return readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)))
      .sort();
  } catch {
    return [];
  }
}

function manifestFiles(): readonly string[] {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { readonly files?: readonly string[] };
  assert.ok(Array.isArray(manifest.files), "package.json must declare a release list");
  return manifest.files ?? [];
}

/** A package root whose manifest is the real one and whose tree has one of everything. */
function stagedPackage(): { readonly root: string; readonly paths: readonly string[] } {
  mkdirSync(STAGING_ROOT, { recursive: true });
  const root = mkdtempSync(join(STAGING_ROOT, "pws-b4-pack-"));
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "pws-b4-staged", version: "0.0.0", private: true, files: manifestFiles() }, null, 2)}\n`);
  const planted = [
    "README.md",
    "docs/USAGE.md",
    "dist/index.js",
    "dist/catalog/integrity.js",
    "schemas/v2/scenario.catalog.schema.json",
    "scenarios/catalog/workflow-closeout/one.scenario.json",
    "scenarios/catalog/catalog.index.json",
    "scenarios/drafts/incident/run-1/single.scenario.json",
    "scenarios/candidates/incident/one.scenario.json",
    "scenarios/r1/defect-retry-loses-context.ts",
    ".pi/artifacts/runs/x/1/report.json",
    "scratch/notes.md",
    "src/index.ts",
    "test/catalog/probe.test.ts",
  ];
  for (const path of planted) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), "{}\n");
  }
  return { root, paths: packPaths(root) };
}

test("the release ships the build output, the schemas, the author guide and the catalog index", () => {
  const present = new Set(packPaths(ROOT));
  const required = [
    "package.json",
    "README.md",
    "bin/pi-workflow-simulator.mjs",
    "dist/index.js",
    "dist/catalog/index.js",
    "dist/catalog/build.js",
    "dist/catalog/documents.js",
    "dist/catalog/integrity.js",
    "dist/catalog/write.js",
    "dist/catalog/command.js",
  ];
  for (const path of required) assert.ok(present.has(path), `${path} must ship`);
  // Every schema that exists must ship, including the catalog profile the index and
  // the promotion gate both name.
  const schemas = filesUnder("schemas/v2");
  assert.ok(schemas.includes("schemas/v2/scenario.catalog.schema.json"));
  for (const schema of schemas) assert.ok(present.has(schema), `${schema} must ship`);
});

test("the release never ships drafts, candidates, artifacts, scratch, tests, sources or legacy TS", () => {
  const forbidden = ["scenarios/drafts/", "scenarios/candidates/", "artifacts/", "scratch/", "test/", "src/", "scripts/", ".pi/"];
  for (const path of packPaths(ROOT)) {
    for (const prefix of forbidden) assert.equal(path.startsWith(prefix), false, `${path} must never ship (matched ${prefix})`);
    if (!path.startsWith("dist/")) assert.equal(path.endsWith(".ts"), false, `${path} is a source file; only the build output ships`);
    assert.equal(path.endsWith(".tmp"), false, `${path} is a staging fragment`);
    // Documentation beyond README/CHANGELOG/LICENSE is repository material: the
    // usage guide, research notes, ADRs and the evidence archive stay out of the
    // tarball (the pinned release list lives in test/extension/package-entry.test.ts).
    assert.equal(path.startsWith("docs/"), false, `${path} is repository documentation, not release material`);
  }
});

test("the staged manifest proves both directions for the published catalog", () => {
  const staged = stagedPackage();
  try {
    const present = new Set(staged.paths);
    for (const path of ["scenarios/catalog/workflow-closeout/one.scenario.json", "scenarios/catalog/catalog.index.json", "schemas/v2/scenario.catalog.schema.json", "dist/index.js"]) {
      assert.ok(present.has(path), `${path} must ship when it exists`);
    }
    for (const path of ["scenarios/drafts/incident/run-1/single.scenario.json", "scenarios/candidates/incident/one.scenario.json", "scenarios/r1/defect-retry-loses-context.ts", ".pi/artifacts/runs/x/1/report.json", "scratch/notes.md", "src/index.ts", "test/catalog/probe.test.ts", "docs/USAGE.md"]) {
      assert.equal(present.has(path), false, `${path} must never ship`);
    }
    // And the manifest is what decides it: dropping the catalog entry would be caught.
    assert.ok(manifestFiles().includes("scenarios/catalog"), "the manifest must name the published catalog directory");
  } finally {
    rmSync(staged.root, { recursive: true, force: true });
  }
});
