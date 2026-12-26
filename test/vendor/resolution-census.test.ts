import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { vendorRepoRoot } from "./root.ts";

/**
 * Wiring census for the pinned baseline resolvers (pi-workflow-simulator#106).
 *
 * `test/vendor/upstream.ts` is the single fact source for "which bytes are the
 * vendored baseline". Its two entry points - `availableUpstream` (provenance
 * callers) and `pinnedUpstreamRoot` (the alias oracle) - are consumed by a
 * closed set of test modules. A new consumer that skips the resolver, or a
 * recorded consumer that stopped importing it, must show up as a diff here;
 * otherwise a module could quietly revert to the mutable checkout's HEAD.
 */
const ROOT = vendorRepoRoot();
const RESOLVERS = ["availableUpstream", "pinnedUpstreamRoot"] as const;

/** Every `test/**` module that imports a baseline resolver, with the symbols it takes. */
const RESOLUTION_CONSUMERS: readonly { readonly path: string; readonly symbols: readonly string[] }[] = [
  { path: "test/agents/upstream-alias-oracle.ts", symbols: ["pinnedUpstreamRoot"] },
  { path: "test/agents/vendor-regions.test.ts", symbols: ["availableUpstream"] },
  { path: "test/vendor/baseline-pairing.test.ts", symbols: ["availableUpstream"] },
  { path: "test/vendor/header-capability.test.ts", symbols: ["availableUpstream"] },
  { path: "test/vendor/projection-guard.test.ts", symbols: ["availableUpstream"] },
  { path: "test/vendor/provenance.ts", symbols: ["availableUpstream"] },
  { path: "test/vendor/vendor-provenance.test.ts", symbols: ["availableUpstream"] },
];

const IMPORT_BLOCK = /import\s+(?:type\s+)?\{([\s\S]*?)\}\s*from\s*["'][^"']+["']/gu;

function importedResolverSymbols(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(IMPORT_BLOCK)) {
    const names = (match[1] ?? "")
      .split(",")
      .map((part) => part.trim().replace(/^type\s+/u, "").split(/\s+as\s+/u)[0] ?? "")
      .filter(Boolean);
    for (const name of names) {
      if ((RESOLVERS as readonly string[]).includes(name) && !found.includes(name)) found.push(name);
    }
  }
  return found.sort();
}

/** Walks the whole `<repoRoot>/test` tree for `.ts` modules importing a resolver. */
function resolutionConsumers(repoRoot: string): { readonly path: string; readonly symbols: readonly string[] }[] {
  const found: { readonly path: string; readonly symbols: readonly string[] }[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile() && entry.name.endsWith(".ts")) {
        const symbols = importedResolverSymbols(readFileSync(absolute, "utf8"));
        if (symbols.length > 0) found.push({ path: relative(repoRoot, absolute).split(sep).join("/"), symbols });
      }
    }
  };
  walk(join(repoRoot, "test"));
  return found.sort((left, right) => left.path.localeCompare(right.path));
}

test("every test module that imports a baseline resolver is recorded, in both directions", () => {
  const expected = [...RESOLUTION_CONSUMERS]
    .map((entry) => ({ path: entry.path, symbols: [...entry.symbols].sort() }))
    .sort((left, right) => left.path.localeCompare(right.path));
  assert.deepEqual(resolutionConsumers(ROOT), expected);
});

test("the census domain is the whole test tree, proven with a synthetic tree", () => {
  const root = mkdtempSync(join("/mnt/tmp", "pws-resolver-census-"));
  try {
    const write = (path: string, content: string): void => {
      const absolute = join(root, path);
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, content);
    };
    // Built through a template so this fixture does not itself read as a live
    // import of the resolver to the scanner under test.
    const importLine = (names: string, from: string): string => `import { ${names} } from "${from}";\n`;
    write("test/a.ts", importLine("availableUpstream", "./vendor/upstream.ts"));
    write("test/deep/nested/b.ts", importLine("\n  pinnedUpstreamRoot,\n  readUpstreamCommit,\n", "../vendor/upstream.ts"));
    write("test/unrelated.ts", importLine("readFileSync", "node:fs"));
    // Same syntax outside the domain: not scanned (the domain is test/**/*.ts).
    write("src/outside.ts", importLine("availableUpstream", "../test/vendor/upstream.ts"));
    write("docs/outside.md", importLine("availableUpstream", "./x.ts"));
    assert.deepEqual(resolutionConsumers(root), [
      { path: "test/a.ts", symbols: ["availableUpstream"] },
      { path: "test/deep/nested/b.ts", symbols: ["pinnedUpstreamRoot"] },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
