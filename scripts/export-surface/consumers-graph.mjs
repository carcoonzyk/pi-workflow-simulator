/**
 * First-party consumer graph (pi-workflow-simulator#101).
 *
 * A conditional classification is only as strong as its *derivation*. The ledger may say
 * "this export's consumers are all modules the production census reports as unused", but
 * that claim is worthless if a human typed it: the same human can delete the consumer and
 * leave the claim behind. So the guard derives the consumer set from the tree every run and
 * refuses a ledger record that no longer matches (#101, "unconsumed exports must not be
 * legalised permanently").
 *
 * Two deliberate scoping rules, both of them conservative:
 *
 * 1. **Consumers are shipped modules only** (`src/`, the tree `tsconfig.build.json`
 *    compiles). A test, doc or script that imports a symbol is *not* shipment evidence -
 *    the production profile exists exactly to stop test-only references from keeping a
 *    runtime-dead export alive. A test-only consumer therefore derives to zero consumers,
 *    and zero consumers is a refusal, never a pass.
 * 2. **Every edge counts, including re-exports.** `export { x } from` and `export * from`
 *    are consumers too, so a barrel cannot be used to erase a consumer set by re-exporting
 *    it from an unshipped module.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { extname, join, posix, relative } from "node:path";

/** The shipped tree: `tsconfig.build.json#compilerOptions.rootDir`. */
const SHIPPED_ROOT = "src";

const EXTENSIONS = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "artifacts", ".git", "coverage"]);

/** `import x from`, `import { a, b } from`, `import * as ns from`, `import type {...} from`. */
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;
const IMPORT = /import\s+(?:type\s+)?([A-Za-z_$][\w$]*)?\s*,?\s*(?:\{([^}]*)\}|\*\s+as\s+([A-Za-z_$][\w$]*))?\s*from\s+["']([^"']+)["']/gu;
/** `export { a, b } from` and `export * from`: a re-export is a consumer of the source. */
const REEXPORT = /export\s+(?:type\s+)?(?:(\{([^}]*)\})|(\*))\s*from\s*["']([^"']+)["']/gu;

/**
 * Comments carry import-shaped prose in this repository (every module documents the edge
 * it owns), so they are stripped before the scan or the graph would contain phantom edges.
 *
 * @param {string} source
 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/(^|[^:])\/\/[^\n]*/gu, "$1");
}

/**
 * Resolve a relative specifier to a repository-relative module path, or null when it is a
 * package import or escapes the root.
 *
 * @param {string} fromModule
 * @param {string} specifier
 * @param {(candidate: string) => boolean} exists
 */
function resolveSpecifier(fromModule, specifier, exists) {
  if (!specifier.startsWith(".")) return null;
  const base = posix.normalize(posix.join(posix.dirname(fromModule), specifier));
  if (base.startsWith("..")) return null;
  for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

/**
 * The exported names of an import/export list, using the name a consumer sees.
 *
 * @param {string} list
 */
function namesIn(list) {
  const names = [];
  for (const raw of list.split(",")) {
    const item = raw.trim().replace(/^type\s+/u, "");
    if (item.length === 0) continue;
    const parts = item.split(/\s+as\s+/u);
    names.push((parts[0] ?? item).trim());
  }
  return names;
}

/**
 * @param {string} dir
 * @param {string} root
 * @param {string[]} into
 */
function sourceFiles(dir, root, into) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) sourceFiles(full, root, into);
      continue;
    }
    if (EXTENSIONS.has(extname(entry.name))) into.push(relative(root, full).split("\\").join("/"));
  }
}

/**
 * The import/re-export graph of the shipped tree.
 *
 * @param {{ root: string, scanRoot?: string }} options
 * @returns {{ files: string[], edges: Map<string, Map<string, { names: Set<string>, namespace: Set<string>, star: boolean }>> }}
 */
export function buildImportGraph({ root, scanRoot = SHIPPED_ROOT }) {
  const files = [];
  sourceFiles(join(root, scanRoot), root, files);
  const present = new Set(files);
  const exists = (candidate) => present.has(candidate) || existsSync(join(root, candidate));
  /** @type {Map<string, Map<string, { names: Set<string>, namespace: Set<string>, star: boolean }>>} */
  const edges = new Map();
  for (const file of files.sort()) {
    let source;
    try {
      source = stripComments(readFileSync(join(root, file), "utf8"));
    } catch {
      continue;
    }
    /** @type {Map<string, { names: Set<string>, namespace: Set<string>, star: boolean }>} */
    const perTarget = new Map();
    const slotFor = (target) => {
      let slot = perTarget.get(target);
      if (slot === undefined) {
        slot = { names: new Set(), namespace: new Set(), star: false };
        perTarget.set(target, slot);
      }
      return slot;
    };
    for (const match of source.matchAll(IMPORT)) {
      const target = resolveSpecifier(file, match[4] ?? "", exists);
      if (target === null) continue;
      const slot = slotFor(target);
      for (const name of namesIn(match[2] ?? "")) slot.names.add(name);
      if (match[3] !== undefined) slot.namespace.add(match[3]);
    }
    for (const match of source.matchAll(REEXPORT)) {
      const target = resolveSpecifier(file, match[4] ?? "", exists);
      if (target === null) continue;
      const slot = slotFor(target);
      if (match[3] === "*") slot.star = true;
      for (const name of namesIn(match[2] ?? "")) slot.names.add(name);
    }
    if (perTarget.size > 0) edges.set(file, perTarget);
  }
  return { files, edges };
}

/**
 * Every shipped module that consumes `symbol` from `module`, derived from the tree.
 *
 * A namespace consumer only counts when the file actually reads `ns.symbol`, so
 * `import * as ns` plus no use is not evidence of consumption.
 *
 * @param {{ root: string, graph: ReturnType<typeof buildImportGraph>, module: string, symbol: string }} input
 * @returns {{ consumers: string[], evidence: { module: string, via: string }[] }}
 */
export function consumersOf({ root, graph, module, symbol }) {
  const consumers = [];
  const evidence = [];
  for (const [importer, perTarget] of [...graph.edges].sort(([left], [right]) => (left < right ? -1 : 1))) {
    const slot = perTarget.get(module);
    if (slot === undefined) continue;
    if (slot.names.has(symbol)) {
      consumers.push(importer);
      evidence.push({ module: importer, via: "import" });
      continue;
    }
    if (slot.star) {
      consumers.push(importer);
      evidence.push({ module: importer, via: "export-star" });
      continue;
    }
    let used = false;
    for (const namespace of slot.namespace) {
      // Both halves are identifier tokens by construction; anything else cannot come out of
      // an `import * as ns` statement, so the refusal keeps the scan honest (and the
      // expression below a literal-shaped identifier match rather than a user pattern).
      if (!IDENTIFIER.test(namespace) || !IDENTIFIER.test(symbol)) continue;
      const text = stripComments(readFileSync(join(root, importer), "utf8"));
      if (new RegExp(`\\b${namespace}\\.${symbol}\\b`, "u").test(text)) used = true;
    }
    if (used) {
      consumers.push(importer);
      evidence.push({ module: importer, via: "namespace" });
    }
  }
  return { consumers: [...new Set(consumers)].sort(), evidence };
}
