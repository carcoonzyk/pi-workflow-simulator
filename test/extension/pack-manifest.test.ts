import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The release manifest gate (delivery contract #45 section 3; ticket #53).
 *
 * `npm pack --dry-run --json` is the only honest source for "what ships": a `files`
 * array is a claim, the pack list is the fact. The positive list is derived from the
 * repository (every schema file that exists must ship) and the negative list is a
 * closed set of directories that must never leak evidence, drafts or sources.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

function packedFiles(): readonly string[] {
  const result = spawnSync("npm", ["pack", "--dry-run", "--json"], { cwd: ROOT, encoding: "utf8", timeout: 180_000 });
  assert.equal(result.status, 0, `npm pack failed: ${result.stderr ?? ""}`);
  const raw = result.stdout ?? "";
  const start = raw.indexOf("[");
  assert.notEqual(start, -1, "npm pack --dry-run --json must print a JSON array");
  const parsed = JSON.parse(raw.slice(start)) as readonly { readonly files: readonly { readonly path: string }[] }[];
  const first = parsed[0];
  assert.ok(first !== undefined);
  return first.files.map((entry) => entry.path);
}

function filesUnder(directory: string): readonly string[] {
  if (!existsSync(join(ROOT, directory))) return [];
  return readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)))
    .sort();
}

test("npm pack ships the built entry, the schemas and the published catalog", () => {
  const files = packedFiles();
  const present = new Set(files);
  for (const required of ["package.json", "README.md", "CHANGELOG.md", "LICENSE", "dist/index.js", "dist/extension/index.js"]) {
    assert.ok(present.has(required), `${required} must ship`);
  }
  // Lane A4 (#53): the new entry points are part of the release, not of the source tree.
  for (const required of ["dist/cli/index.js", "dist/catalog/index.js", "dist/report/v2/build.js", "dist/extension/validate-tool.js"]) {
    assert.ok(present.has(required), `${required} must ship`);
  }
  // Every schema file that exists must ship: a validator without its schema is broken.
  const schemas = filesUnder("schemas/v2");
  assert.ok(schemas.length >= 3, "the v2 schema set must exist");
  for (const schema of schemas) assert.ok(present.has(schema), `${schema} must ship`);
});

test("npm pack never ships drafts, candidates, artifacts, sources or legacy tools", () => {
  const files = packedFiles();
  const forbidden = ["scenarios/drafts/", "scenarios/candidates/", "artifacts/", "scripts/legacy/", "test/", "src/", ".pi/"];
  for (const path of files) {
    for (const prefix of forbidden) {
      assert.equal(path.startsWith(prefix), false, `${path} must never ship (matched ${prefix})`);
    }
    // `dist/**/*.d.ts` declarations are part of the published types; nothing else may
    // be a TypeScript source.
    if (!path.startsWith("dist/")) {
      assert.equal(path.endsWith(".ts"), false, `${path} is a source file; only the build output ships`);
    }
  }
  // A sanitized export or a scratch run must not ride along either.
  for (const path of files) {
    assert.equal(path.includes(".tmp"), false, `${path} is a temporary file`);
    assert.equal(path.endsWith("report.json"), false, `${path} is run evidence`);
  }
});

test("the published catalog ships when it exists, and only then", () => {
  const files = packedFiles();
  const present = new Set(files);
  const catalog = filesUnder("scenarios/catalog");
  for (const path of catalog) {
    assert.ok(present.has(path), `${path} is published catalog content and must ship`);
  }
  // The manifest names the directory whether or not B4 has populated it yet; the
  // positive loop above is vacuous until it exists and binding afterwards.
  const manifest = JSON.parse(String(spawnSync("cat", [join(ROOT, "package.json")], { encoding: "utf8" }).stdout)) as { readonly files: readonly string[] };
  assert.ok(manifest.files.includes("scenarios/catalog"), "the manifest must name the published catalog directory");
  assert.ok(manifest.files.includes("schemas/v2"), "the manifest must name the schema directory");
  assert.equal(manifest.files.includes("src"), false, "sources never ship");
});
