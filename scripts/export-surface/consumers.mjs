/**
 * The real runtime consumer set of an exception (pi-workflow-simulator#99).
 *
 * #95's review (N6) found the hole this module closes: the ledger guard reduced two script
 * consumers of the same export to one *identity*, so removing either call site left the gate
 * green. An exception must therefore name its consumers one by one, and the guard must derive
 * the real set from the tree rather than trust the ledger:
 *
 * 1. every `package.json` script is scanned for the string dynamic import the census cannot
 *    see (`await import('./m.ts'); m.symbol(...)`) - all of them, no first-N, no break;
 * 2. the imported module is followed through its re-export list (`export { x } from`,
 *    `export * from`) down to the module that declares the symbol, because knip reports the
 *    barrel edge and the declaration edge as two identities and both are audited;
 * 3. an exception's consumer set is every script whose chain contains the exception's module.
 *
 * Derivation is fail-closed: a script whose chain cannot be resolved contributes nothing and
 * says why, so a broken chain shows up as an unproven registered consumer instead of silence.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { parseIdentity } from "./identity.mjs";
import { consumerIdForScript } from "./probe-schema.mjs";

/** `await import('./src/catalog/index.ts'); m.catalogIndexScript(...)` - the audited shape. */
const SCRIPT_SITE = /await import\('\.\/([^']+)'\);\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/gu;
const REEXPORT_LIST = /export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/u;
const REEXPORT_STAR = /export\s+\*\s+from\s*["']([^"']+)["']/u;
const LOCAL_LIST = /export\s+(?:type\s+)?\{([^}]*)\}/u;
const MAX_HOPS = 12;

/** @param {string} value */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * The exported names of an export list, using the *local* name a consumer sees
 * (`orig as alias` exports `alias`).
 *
 * @param {string} list
 */
function exportedNames(list) {
  const names = [];
  for (const raw of list.split(",")) {
    const item = raw.trim().replace(/^type\s+/u, "");
    if (item.length === 0) continue;
    const parts = item.split(/\s+as\s+/u);
    names.push((parts[parts.length - 1] ?? item).trim());
  }
  return names;
}

/**
 * The script regex already anchors on `'./`, so the captured specifier is repository
 * relative. Normalise it; a path that escapes the root is not a first-party consumer.
 *
 * @param {string} specifier
 */
function moduleFromImport(specifier) {
  const normalized = posix.normalize(specifier);
  if (normalized.length === 0 || normalized === "." || normalized.startsWith("..") || normalized.startsWith("/")) return null;
  return normalized;
}

/**
 * Resolve a re-export target against the importing module's directory.
 *
 * @param {string} fromModule
 * @param {string} specifier
 */
function resolveReexport(fromModule, specifier) {
  if (!specifier.startsWith(".")) return null;
  const joined = posix.normalize(posix.join(posix.dirname(fromModule), specifier));
  if (joined.startsWith("..")) return null;
  return joined;
}

/**
 * Every module between `module` and the declaration of `symbol`, inclusive.
 *
 * @param {{ root: string, module: string, symbol: string, seen?: Set<string>, hops?: number }} input
 * @returns {{ ok: true, modules: Set<string> } | { ok: false, reason: string }}
 */
function originChain(input) {
  const { root, module, symbol, seen = new Set(), hops = 0 } = input;
  if (hops > MAX_HOPS) return { ok: false, reason: `the re-export chain at ${module} is deeper than ${MAX_HOPS} hops` };
  if (seen.has(module)) return { ok: true, modules: new Set() };
  seen.add(module);
  const file = join(root, module);
  if (!existsSync(file)) return { ok: false, reason: `the module a script imports is not on disk: ${module}` };
  const text = String(readFileSync(file, "utf8"));
  const declaration = new RegExp(
    `export\\s+(?:declare\\s+)?(?:async\\s+)?(?:function|class|const|let|var|interface|type|enum)\\s+${escapeRegExp(symbol)}\\b`,
    "u",
  );
  const modules = new Set();
  for (const chunk of text.split(";")) {
    if (!chunk.includes("export")) continue;
    if (declaration.test(chunk)) {
      modules.add(module);
      continue;
    }
    const fromList = REEXPORT_LIST.exec(chunk);
    if (fromList !== null) {
      if (!exportedNames(fromList[1] ?? "").includes(symbol)) continue;
      const target = resolveReexport(module, fromList[2] ?? "");
      if (target === null) return { ok: false, reason: `${module} re-exports ${symbol} from outside the repository root` };
      const nested = originChain({ root, module: target, symbol, seen, hops: hops + 1 });
      if (nested.ok === false) return nested;
      modules.add(module);
      for (const item of nested.modules) modules.add(item);
      continue;
    }
    const star = REEXPORT_STAR.exec(chunk);
    if (star !== null) {
      const target = resolveReexport(module, star[1] ?? "");
      if (target === null) return { ok: false, reason: `${module} re-exports outside the repository root` };
      const nested = originChain({ root, module: target, symbol, seen, hops: hops + 1 });
      if (nested.ok === false) return nested;
      for (const item of nested.modules) modules.add(item);
      continue;
    }
    const localList = LOCAL_LIST.exec(chunk);
    if (localList !== null && exportedNames(localList[1] ?? "").includes(symbol)) modules.add(module);
  }
  if (modules.size === 0) return { ok: false, reason: `${module} does not export ${symbol}, so the script's import chain is broken` };
  return { ok: true, modules };
}

/**
 * Every string dynamic import in every `package.json` script.
 *
 * @param {{ root: string }} input
 * @returns {{ ok: true, sites: { consumer: string, module: string, symbol: string }[] } | { ok: false, reason: string }}
 */
function scriptConsumerSites({ root }) {
  const file = join(root, "package.json");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { ok: false, reason: `package.json is unreadable: ${error instanceof Error ? error.message : String(error)}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, reason: `package.json is not JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  const scripts = parsed !== null && typeof parsed === "object" ? (parsed.scripts ?? {}) : {};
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
  return { ok: true, sites };
}

/**
 * The derived consumer set for each exception identity.
 *
 * @param {{ root: string, exceptions: readonly { identity: string }[] }} input
 * @returns {{ ok: true, byIdentity: Map<string, { actual: string[], reasons: string[] }>, sites: object[] } | { ok: false, reason: string }}
 */
export function deriveConsumerSets({ root, exceptions }) {
  const sites = scriptConsumerSites({ root });
  if (sites.ok === false) return sites;
  const chains = new Map();
  const byIdentity = new Map();
  for (const entry of exceptions) {
    const parsed = parseIdentity(entry.identity);
    const actual = new Set();
    const reasons = [];
    for (const site of sites.sites) {
      if (site.symbol !== parsed.symbol) continue;
      const key = `${site.module}#${site.symbol}`;
      let chain = chains.get(key);
      if (chain === undefined) {
        chain = originChain({ root, module: site.module, symbol: site.symbol });
        chains.set(key, chain);
      }
      if (chain.ok === false) {
        reasons.push(`${site.consumer}: ${chain.reason}`);
        continue;
      }
      if (chain.modules.has(parsed.module)) actual.add(site.consumer);
    }
    byIdentity.set(entry.identity, { actual: [...actual].sort(), reasons: [...new Set(reasons)].sort() });
  }
  return { ok: true, byIdentity, sites: sites.sites };
}
