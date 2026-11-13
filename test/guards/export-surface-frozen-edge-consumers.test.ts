import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";

import { REPO_ROOT } from "../fixtures/export-surface/harness.ts";

/**
 * Test-only re-export edge inventory (pi-workflow-simulator#94 fix round 1, review B2).
 *
 * #94 forbids "rewriting a consumer onto a barrel". The shape that rule protects
 * against is invisible to the census: a barrel re-export whose only reader is a test
 * file is *used* in the default profile, so knip reports nothing, and the ratchet can
 * never see that the edge is debt.
 *
 * The delivered ledger therefore keeps a small, explicitly named set of such edges:
 * deleting one would make its origin module production-unreachable (knip then drops
 * every finding of that module in the production profile), which is a re-freeze of a
 * different wave, not a dead-edge deletion. This guard pins that set by name, so
 * "keep a dead edge alive with a test import" cannot silently become a new habit:
 * every member is listed here with the module it would strand, and the computed set
 * must equal this list exactly.
 */
const REGISTRY = join(REPO_ROOT, "config", "export-surface");
const SCAN_ROOTS = ["src", "test", "docs", "scripts", "bin", "tools"];
const EXTENSIONS = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "artifacts", ".git"]);

/**
 * The reviewed set: frozen barrel edges whose only consumers are tests.
 *
 * #98 adds the `src/catalog/index.ts` surface. The barrel was outside the production graph
 * under the old census input (it was a non-`!` entry, so knip's production mode skipped it and
 * the whole catalog module was measured as one unused file); with the audited runtime entry in
 * place its re-export edges are measured, and every one of them is read only by the test suite.
 * They are frozen debt for the #95 waves, not a licence: the census now sees them.
 */
const TEST_ONLY_EDGES = [
  "exports:src/catalog/index.ts#CATALOG_INDEX_FILE",
  "exports:src/catalog/index.ts#CATALOG_INDEX_USAGE",
  "exports:src/catalog/index.ts#CATALOG_SUBDIR",
  "exports:src/catalog/index.ts#PACKAGE_ROOT",
  "exports:src/catalog/index.ts#catalogDocuments",
  "exports:src/catalog/index.ts#catalogIndexPathFor",
  "exports:src/catalog/index.ts#catalogRootFor",
  "exports:src/catalog/index.ts#parseCatalogIndex",
  "exports:src/catalog/index.ts#renderCatalogIndex",
  "exports:src/catalog/index.ts#resolveCatalogReference",
  "exports:src/catalog/index.ts#runCatalogIndexCommand",
  "exports:src/catalog/index.ts#verifyCatalogIndex",
  "exports:src/catalog/index.ts#writeCatalogIndex",
  "exports:src/predicates/index.ts#compileChecks",
  "exports:src/predicates/index.ts#evaluateChecks",
  "exports:src/report/index.ts#buildReportV1",
  "exports:src/report/index.ts#renderSummary",
  "exports:src/report/index.ts#writeReportArtifacts",
  "exports:src/scenario/compile/index.ts#clearPackSchemaCache",
  "exports:src/scenario/compile/index.ts#packBuildOk",
  "exports:src/scenario/compile/index.ts#packSchemaDigest",
  "exports:src/scenario/json/index.ts#clearScenarioSchemaCache",
  "exports:src/scenario/json/index.ts#scenarioSchemaSha256",
  "types:src/catalog/index.ts#CatalogIndex",
  "types:src/catalog/index.ts#CatalogIndexEntry",
  "types:src/catalog/index.ts#CatalogIndexVerification",
  "types:src/catalog/index.ts#CatalogIndexWriteResult",
].sort();

interface Record_ {
  readonly identity: string;
}

interface Manifest {
  readonly baselineShards: readonly string[];
}

function parseIdentity(identity: string): { kind: string; module: string; symbol: string } {
  const colon = identity.indexOf(":");
  const hash = identity.indexOf("#");
  return { kind: identity.slice(0, colon), module: identity.slice(colon + 1, hash), symbol: identity.slice(hash + 1) };
}

function baselineIdentities(): string[] {
  const manifest = JSON.parse(readFileSync(join(REGISTRY, "manifest.json"), "utf8")) as Manifest;
  const out: string[] = [];
  for (const shard of manifest.baselineShards) {
    for (const line of readFileSync(join(REGISTRY, shard), "utf8").split("\n")) {
      if (line.trim().length === 0) continue;
      out.push((JSON.parse(line) as Record_).identity);
    }
  }
  return out;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/(^|[^:])\/\/[^\n]*/gu, "$1");
}

/** A barrel declares nothing of its own: only `export [type] {...} from` / `export * from`. */
function isBarrelModule(module: string): boolean {
  const source = stripComments(readFileSync(join(REPO_ROOT, module), "utf8"));
  const remainder = source.replace(/export\s+(?:type\s+)?(?:\{[^}]*\}|\*(?:\s+as\s+[A-Za-z_$][\w$]*)?)\s+from\s+["'][^"']+["'];?/gu, "");
  return remainder.trim().length === 0;
}

function sourceFiles(dir: string, into: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) sourceFiles(full, into);
      continue;
    }
    if (EXTENSIONS.has(extname(entry.name))) into.push(relative(REPO_ROOT, full).split("\\").join("/"));
  }
}

function resolveSpecifier(from: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = join(REPO_ROOT, dirname(from), specifier);
  for (const candidate of [base, base + ".ts", join(base, "index.ts")]) {
    try {
      if (statSync(candidate).isFile()) return relative(REPO_ROOT, candidate).split("\\").join("/");
    } catch {
      // next candidate
    }
  }
  return null;
}

const IMPORT = /import\s+(?:type\s+)?([A-Za-z_$][\w$]*)?\s*,?\s*(?:\{([^}]*)\}|\*\s+as\s+([A-Za-z_$][\w$]*))?\s*from\s+["']([^"']+)["']/gu;

type Imports = Map<string, Map<string, { names: Set<string>; namespace: boolean }>>;

function importGraph(): Imports {
  const files: string[] = [];
  for (const root of SCAN_ROOTS) sourceFiles(join(REPO_ROOT, root), files);
  const graph: Imports = new Map();
  for (const file of files) {
    const source = stripComments(readFileSync(join(REPO_ROOT, file), "utf8"));
    for (const match of source.matchAll(IMPORT)) {
      const target = resolveSpecifier(file, match[4] ?? "");
      if (target === null) continue;
      const names = (match[2] ?? "")
        .split(",")
        .map((part) => part.trim().replace(/^type\s+/u, "").split(/\s+as\s+/u)[0] ?? "")
        .filter((name) => name.length > 0);
      let perModule = graph.get(file);
      if (perModule === undefined) {
        perModule = new Map();
        graph.set(file, perModule);
      }
      const slot = perModule.get(target) ?? { names: new Set<string>(), namespace: false };
      for (const name of names) slot.names.add(name);
      if ((match[2] ?? "").trim().length === 0 && match[3] !== undefined) slot.namespace = true;
      perModule.set(target, slot);
    }
  }
  return graph;
}

function testOnlyEdges(): string[] {
  const graph = importGraph();
  const out: string[] = [];
  for (const identity of baselineIdentities()) {
    const { kind, module, symbol } = parseIdentity(identity);
    if (kind !== "exports" && kind !== "types") continue;
    if (!isBarrelModule(module)) continue;
    const consumers: string[] = [];
    for (const [importer, perModule] of graph) {
      const slot = perModule.get(module);
      if (slot === undefined) continue;
      if (slot.namespace || slot.names.has(symbol)) consumers.push(importer);
    }
    if (consumers.every((file) => file.startsWith("test/"))) out.push(identity);
  }
  return out.sort();
}

test("the frozen ledger holds exactly the reviewed set of test-only barrel edges", () => {
  assert.deepEqual(
    testOnlyEdges(),
    [...TEST_ONLY_EDGES],
    "a barrel re-export that only a test reads must be deleted at its origin, not frozen as debt; if one has to stay, name it here with the module it would strand",
  );
});

test("every named test-only edge still names a barrel that exists", () => {
  const missing = TEST_ONLY_EDGES.filter((identity) => !isBarrelModule(parseIdentity(identity).module));
  assert.deepEqual(missing, [], "a pinned edge must still be a re-export on a real barrel module");
});
