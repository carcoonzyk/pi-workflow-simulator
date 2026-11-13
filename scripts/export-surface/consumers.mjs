/**
 * The real runtime consumer set of an exception (pi-workflow-simulator#99, widened by #102).
 *
 * #95's review (N6) found the hole this module closes: the ledger guard reduced two script
 * consumers of the same export to one *identity*, so removing either call site left the gate
 * green. An exception must therefore name its consumers one by one, and the guard must derive
 * the real set from the tree rather than trust the ledger.
 *
 * Since #102 the derivation understands all three grammar forms the ledger accepts
 * (`consumer-sites.mjs` enumerates them):
 *
 * 1. **script** - the site is the string dynamic import the census cannot see
 *    (`await import('./m.ts'); m.symbol(...)`); the imported module is followed through its
 *    re-export list (`export { x } from`, `export * from`) down to the module that declares
 *    the symbol, because knip reports the barrel edge and the declaration edge as two
 *    identities and both are audited;
 * 2. **extension route** - `package.json#pi.extensions.<index>` is mapped back to the authored
 *    module and the same chain walk decides whether that route really reaches the symbol. This
 *    is the only way a `dist` consumer may be claimed;
 * 3. **runtime file** - a `bin/`, `tools/` or `scripts/` file counts when one of the modules it
 *    imports or re-exports resolves to the exception's module through the symbol chain.
 *
 * Derivation is fail-closed: a tree that cannot be read (unparseable `package.json`, an
 * extension route that maps to no authored module, unreadable runtime roots) contributes
 * nothing and says why, so a broken derivation shows up as an unproven registered consumer
 * instead of silence. The comparison itself stays bidirectional in `probe.mjs`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { deriveConsumerSites } from "./consumer-sites.mjs";
import { parseIdentity } from "./identity.mjs";

const REEXPORT_LIST = /export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/u;
const REEXPORT_STAR = /export\s+\*\s*from\s*["']([^"']+)["']/u;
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
  if (!existsSync(file)) return { ok: false, reason: `the module a consumer imports is not on disk: ${module}` };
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
  if (modules.size === 0) return { ok: false, reason: `${module} does not export ${symbol}, so the import chain is broken` };
  return { ok: true, modules };
}

/**
 * The derived consumer set for each exception identity.
 *
 * @param {{ root: string, exceptions: readonly { identity: string }[] }} input
 * @returns {{ ok: true, byIdentity: Map<string, { actual: string[], reasons: string[] }>, sites: object[] } | { ok: false, reason: string }}
 */
export function deriveConsumerSets({ root, exceptions }) {
  const sites = deriveConsumerSites({ root });
  if (sites.ok === false) return sites;
  /** @type {Map<string, { ok: true, modules: Set<string> } | { ok: false, reason: string }>} */
  const chains = new Map();
  const chainFor = (module, symbol) => {
    const key = `${module}#${symbol}`;
    let chain = chains.get(key);
    if (chain === undefined) {
      chain = originChain({ root, module, symbol });
      chains.set(key, chain);
    }
    return chain;
  };
  const byIdentity = new Map();
  for (const entry of exceptions) {
    const parsed = parseIdentity(entry.identity);
    const actual = new Set();
    const reasons = [];
    // 1. Scripts: the site names the module the script reaches, so a broken chain is a real
    //    derivation failure and is reported.
    for (const site of sites.scripts) {
      if (site.symbol !== parsed.symbol) continue;
      const chain = chainFor(site.module, site.symbol);
      if (chain.ok === false) {
        reasons.push(`${site.consumer}: ${chain.reason}`);
        continue;
      }
      if (chain.modules.has(parsed.module)) actual.add(site.consumer);
    }
    // 2. Extension routes: the site is the route; the chain starts at the authored module the
    //    route maps to. A module that does not export the symbol is simply not a consumer.
    for (const site of sites.modules) {
      const chain = chainFor(site.module, parsed.symbol);
      if (chain.ok === false) continue;
      if (chain.modules.has(parsed.module)) actual.add(site.consumer);
    }
    // 3. Runtime files: a file counts when one of its imports/re-exports reaches the symbol
    //    through the exception's module.
    for (const site of sites.files) {
      for (const module of site.modules) {
        const chain = chainFor(module, parsed.symbol);
        if (chain.ok === false) continue;
        if (chain.modules.has(parsed.module)) {
          actual.add(site.consumer);
          break;
        }
      }
    }
    byIdentity.set(entry.identity, { actual: [...actual].sort(), reasons: [...new Set(reasons)].sort() });
  }
  return {
    ok: true,
    byIdentity,
    sites: [
      ...sites.scripts.map((site) => ({ consumer: site.consumer, module: site.module, symbol: site.symbol })),
      ...sites.modules.map((site) => ({ consumer: site.consumer, module: site.module })),
      ...sites.files.map((site) => ({ consumer: site.consumer, modules: site.modules })),
    ],
  };
}
