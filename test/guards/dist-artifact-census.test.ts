import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The shipped build tree is exactly the transform of the source tree
 * (pi-workflow-simulator#68 review round 0, blocker B1).
 *
 * `package.json` ships `dist/`, and `tsc -p tsconfig.build.json` **does not propagate
 * deletions**: `dist/` is gitignored, so deleting a module under `src/` leaves its
 * compiled JavaScript and declaration file behind for ever. Review round 0 found exactly
 * that - five orphans (`cli/load-scenario`, `cli/simulation`, `preflight/scenario-module`,
 * `cli/sanitize/policy`, `cli/sanitize/validate`) still inside the 611-entry pack list,
 * one of which is the retired ESM scenario loader. "Produces no verdict in the current
 * wiring" is not the same claim as "is not shipped": the E1 requirement is about the
 * *build product*, so the build product is what is measured here.
 *
 * Three assertions, in the order a reader needs them:
 *
 * 1. **no orphan artifact**: every compiled module under `dist/` has a source module
 *    under `src/`. This is the direct negation of the B1 finding;
 * 2. **no dropped module**: every source module under `src/` was emitted, so a stale
 *    build cannot pass by shipping *less* than the source either (the two directions
 *    together are "the build is the transform of the source", not "the build is a subset");
 * 3. **no dangling relative edge**: no built module imports a relative path whose source
 *    module no longer exists - i.e. the retired loader cannot be reachable from a shipped
 *    artifact even if one reappeared.
 *
 * The guard reads the build product, so it needs a build. `npm run gate`, `npm test`
 * (via `pretest`) and the pack gate all build first; a bare `node --test` on a clean
 * checkout fails here with the command that fixes it instead of passing vacuously.
 * `test/extension/package-entry.test.ts` has the same dependency and states it the same
 * way.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = join(ROOT, "src");
const DIST = join(ROOT, "dist");

/** Every file under `root` whose name ends with `suffix`, as repo-relative POSIX paths. */
function filesEndingWith(root: string, suffix: string): string[] {
  const found: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith(suffix)) found.push(relative(ROOT, path).split("\\").join("/"));
    }
  };
  visit(root);
  return found.sort();
}

/** `dist/a/b.js` -> `src/a/b.ts`; `dist/a/b.d.ts` -> `src/a/b.ts`. */
function sourceOf(artifact: string): string {
  const relativeToDist = artifact.slice("dist/".length);
  const stem = relativeToDist.endsWith(".d.ts") ? relativeToDist.slice(0, -".d.ts".length) : relativeToDist.slice(0, -".js".length);
  return "src/" + stem + ".ts";
}

/** `src/a/b.ts` -> `dist/a/b.js`. */
function artifactOf(source: string): string {
  return "dist/" + source.slice("src/".length, -".ts".length) + ".js";
}

function requireBuild(): void {
  try {
    assert.equal(statSync(DIST).isDirectory(), true);
  } catch {
    assert.fail("dist/ is missing: run `npm run build` (the gate and `npm test` do it for you) before this guard");
  }
}

/** The relative specifiers one built module imports, as root-relative targets. */
function relativeSpecifiers(file: string): readonly string[] {
  const source = readFileSync(join(ROOT, file), "utf8");
  const found: string[] = [];
  for (const match of source.matchAll(/(?:from|import)\s*\(?\s*"(\.\.?\/[^"]+)"/gu)) {
    const specifier = match[1];
    if (specifier === undefined) continue;
    // Only relative edges can dangle; a bare or node: specifier is not a build artifact.
    const resolved = join(dirname(join(ROOT, file)), specifier);
    found.push(relative(ROOT, resolved).split("\\").join("/"));
  }
  return found;
}

test("no shipped artifact outlives the source module it was compiled from", () => {
  requireBuild();
  const sources = new Set(filesEndingWith(SRC, ".ts"));
  const artifacts = [...filesEndingWith(DIST, ".js"), ...filesEndingWith(DIST, ".d.ts")];
  assert.ok(artifacts.length > 50, "the build really produced a tree, saw " + String(artifacts.length) + " artifacts");
  const orphans = artifacts.filter((artifact) => !sources.has(sourceOf(artifact)));
  assert.deepEqual(
    orphans,
    [],
    "these compiled modules have no source module any more, and dist/ is shipped by npm pack: " + orphans.join(", "),
  );
});

test("every source module was emitted, so a stale dist cannot pass by shipping less", () => {
  requireBuild();
  const emitted = new Set(filesEndingWith(DIST, ".js"));
  const missing = filesEndingWith(SRC, ".ts").filter((source) => !emitted.has(artifactOf(source)));
  assert.deepEqual(missing, [], "these source modules were not emitted into dist/: " + missing.join(", "));
});

test("no built module imports a relative path that has no source module", () => {
  requireBuild();
  const sources = new Set(filesEndingWith(SRC, ".ts"));
  const dangling: string[] = [];
  for (const artifact of filesEndingWith(DIST, ".js")) {
    for (const target of relativeSpecifiers(artifact)) {
      const source = target.endsWith(".d.ts") || target.endsWith(".js") ? sourceOf(target) : target;
      if (!sources.has(source)) dangling.push(artifact + " -> " + target);
    }
  }
  assert.deepEqual(dangling, [], "a shipped module points at a module that was deleted from src/: " + dangling.join(", "));
});

test("dist/ is what npm ships, which is why the census is a publication guard", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { readonly files?: readonly string[] };
  assert.equal((pkg.files ?? []).includes("dist"), true, "package.json must publish dist/; otherwise this whole file would be about nothing");
});
