/**
 * Consumer *sites*: every place the tree can reach an export from (pi-workflow-simulator#102).
 *
 * #99 could only derive `package.json#scripts.<name>`, because that was the only consumer
 * grammar the ledger accepted. #96 left that as a declared gap: a `dist` route or a
 * first-party `tools/` file could not be named at all, so "the consumer set is exact" was
 * only true for the form the guard happened to understand.
 *
 * This module enumerates the three derivable forms, and nothing else:
 *
 * 1. **scripts** - every `package.json` script body is scanned for the audited string
 *    dynamic import (`await import('./m.ts'); m.symbol(...)`), which the static census
 *    cannot see. The site keeps the module and the symbol the script actually reaches.
 * 2. **extension routes** - `package.json#pi.extensions.<index>`. This is the *only* legal
 *    way to name a `dist` consumer: the route is mapped back through
 *    `tsconfig.build.json` (outDir -> rootDir, `dist/x.js` -> `src/x.ts`) to the authored
 *    module, and the chain walk continues from there. A route that cannot be mapped is a
 *    *named* fail-closed reason, never a silently empty site list.
 * 3. **first-party runtime files** - `file#<bin|tools|scripts>/<path>`: files outside the
 *    census, matched only when they import or re-export the symbol.
 *
 * The enumeration is deliberately scoped: `src/` is the census body (already measured),
 * `test/` is not shipment evidence, and `dist/` is a build mirror. Those roots are refused
 * by the identifier grammar, so a wider site walk would only create ids nothing may claim.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { extname, join, posix, relative } from "node:path";

import { readBuildLayout } from "./classify.mjs";
import { FILE_CONSUMER_ROOTS, consumerIdForScript } from "./probe-schema.mjs";

/** `await import('./src/catalog/index.ts'); m.catalogIndexScript(...)` - the audited shape. */
const SCRIPT_SITE = /await import\('\.\/([^']+)'\);\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/gu;
const FROM_SPECIFIER = /\bfrom\s*["']([^"']+)["']/gu;
const DYNAMIC_SPECIFIER = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/gu;
const SIDE_EFFECT_SPECIFIER = /\bimport\s*["']([^"']+)["']/gu;
const EXTENSIONS = Object.freeze([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "artifacts", ".git", "coverage"]);

/**
 * Prose in this repository carries import-shaped examples, so comments are stripped before
 * the scan or a doc comment would become a phantom consumer edge.
 *
 * @param {string} source
 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/(^|[^:])\/\/[^\n]*/gu, "$1");
}

/** The script regex already anchors on `'./`, so the capture is repository relative. */
function moduleFromImport(specifier) {
  const normalized = posix.normalize(specifier);
  if (normalized.length === 0 || normalized === "." || normalized.startsWith("..") || normalized.startsWith("/")) return null;
  return normalized;
}

/**
 * Resolve a relative specifier to a repository-relative module path, or null when it is a
 * package import, escapes the root, or is not on disk.
 */
function resolveSpecifier({ root, fromFile, specifier }) {
  if (!specifier.startsWith(".")) return null;
  const base = posix.normalize(posix.join(posix.dirname(fromFile), specifier));
  if (base.startsWith("..")) return null;
  const candidates = [];
  if (EXTENSIONS.includes(extname(base))) candidates.push(base);
  else {
    for (const extension of EXTENSIONS) candidates.push(`${base}${extension}`);
    for (const extension of EXTENSIONS) candidates.push(`${base}/index${extension}`);
  }
  for (const candidate of candidates) {
    if (existsSync(join(root, candidate))) return candidate;
  }
  return null;
}

/** @param {{ root: string }} input */
function readPackage({ root }) {
  const file = join(root, "package.json");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { ok: false, reason: `package.json is unreadable: ${error instanceof Error ? error.message : String(error)}` };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, reason: `package.json is not JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Every string dynamic import in every `package.json` script, in script-name order.
 *
 * @param {unknown} packageValue
 * @returns {{ consumer: string, module: string, symbol: string }[]}
 */
function scriptSites(packageValue) {
  const scripts = packageValue !== null && typeof packageValue === "object" ? (packageValue.scripts ?? {}) : {};
  const sites = [];
  for (const name of Object.keys(scripts).sort()) {
    const command = scripts[name];
    if (typeof command !== "string") continue;
    for (const match of command.matchAll(SCRIPT_SITE)) {
      const module = moduleFromImport(match[1] ?? "");
      const symbol = match[3] ?? "";
      if (module === null || symbol.length === 0) continue;
      sites.push({ consumer: consumerIdForScript(name), module, symbol });
    }
  }
  return sites;
}

/** @param {{ root: string, entry: unknown, index: number, layout: { rootDir: string, outDir: string } }} input */
function mapExtension({ root, entry, index, layout }) {
  const consumer = `package.json#pi.extensions.${String(index)}`;
  if (typeof entry !== "string" || !entry.startsWith("./")) {
    return { ok: false, reason: `${consumer} must be a "./..." path; got ${JSON.stringify(entry)}` };
  }
  let target = entry.slice(2);
  if (target.length === 0) return { ok: false, reason: `${consumer} (${entry}) points at nothing` };
  const last = target.split("/").pop() ?? "";
  if (!EXTENSIONS.includes(extname(last))) target = `${target.replace(/\/+$/u, "")}/index.js`;
  const outputPrefix = `${layout.outDir}/`;
  if (!target.startsWith(outputPrefix)) {
    return {
      ok: false,
      reason: `${consumer} (${entry}) does not point inside the build outputDir "${layout.outDir}", so no authored module can be derived from it`,
    };
  }
  const relativePath = target.slice(outputPrefix.length);
  if (!relativePath.endsWith(".js")) {
    return { ok: false, reason: `${consumer} (${entry}) is not a compiled .js target, so it cannot be mapped to an authored module` };
  }
  const module = `${layout.rootDir}/${relativePath.slice(0, -3)}.ts`;
  if (!existsSync(join(root, module))) {
    return {
      ok: false,
      reason: `${consumer} (${entry}) maps to ${module} through tsconfig.build.json (outDir ${layout.outDir} -> rootDir ${layout.rootDir}), but that module is not on disk`,
    };
  }
  return { ok: true, site: { consumer, module } };
}

/**
 * The `package.json#pi.extensions.<index>` sites, each mapped to its authored module.
 *
 * @param {{ root: string, packageValue: unknown, layout: { rootDir: string, outDir: string } }} input
 */
function extensionSites({ root, packageValue, layout }) {
  const pi = packageValue !== null && typeof packageValue === "object" ? packageValue.pi : undefined;
  const extensions = pi !== null && typeof pi === "object" ? pi.extensions : undefined;
  if (extensions === undefined) return { ok: true, sites: [] };
  if (!Array.isArray(extensions)) {
    return { ok: false, reason: "package.json#pi.extensions must be an array of the package's extension routes" };
  }
  const sites = [];
  for (let index = 0; index < extensions.length; index += 1) {
    const mapped = mapExtension({ root, entry: extensions[index], index, layout });
    if (mapped.ok === false) return mapped;
    sites.push(mapped.site);
  }
  return { ok: true, sites };
}

/** @param {string} dir @param {string} root @param {string[]} into */
function runtimeFiles(dir, root, into) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) runtimeFiles(full, root, into);
      continue;
    }
    if (EXTENSIONS.includes(extname(entry.name))) into.push(relative(root, full).split("\\").join("/"));
  }
}

/**
 * The repository-relative modules one runtime file imports or re-exports.
 *
 * @param {{ root: string, file: string }} input
 * @returns {string[]}
 */
function importedModules({ root, file }) {
  let source;
  try {
    source = stripComments(readFileSync(join(root, file), "utf8"));
  } catch {
    return [];
  }
  const specifiers = new Set();
  for (const pattern of [FROM_SPECIFIER, DYNAMIC_SPECIFIER, SIDE_EFFECT_SPECIFIER]) {
    for (const match of source.matchAll(pattern)) specifiers.add(match[1] ?? "");
  }
  const modules = new Set();
  for (const specifier of specifiers) {
    const resolved = resolveSpecifier({ root, fromFile: file, specifier });
    if (resolved !== null) modules.add(resolved);
  }
  return [...modules].sort();
}

/**
 * Every consumer site the tree can prove, or a named reason why the tree cannot be read.
 *
 * @param {{ root: string }} input
 * @returns {{ ok: true, scripts: object[], modules: object[], files: object[] } | { ok: false, reason: string }}
 */
export function deriveConsumerSites({ root }) {
  const packageRead = readPackage({ root });
  if (packageRead.ok === false) return packageRead;
  const layout = readBuildLayout(root);
  const extensions = extensionSites({ root, packageValue: packageRead.value, layout });
  if (extensions.ok === false) return extensions;
  const files = [];
  try {
    const collected = [];
    for (const dirRoot of FILE_CONSUMER_ROOTS) {
      const base = join(root, dirRoot);
      if (!existsSync(base)) continue;
      runtimeFiles(base, root, collected);
    }
    for (const file of collected.sort()) files.push({ consumer: `file#${file}`, modules: importedModules({ root, file }) });
  } catch (error) {
    return { ok: false, reason: `the first-party runtime roots are unreadable: ${error instanceof Error ? error.message : String(error)}` };
  }
  return { ok: true, scripts: scriptSites(packageRead.value), modules: extensions.sites, files };
}
