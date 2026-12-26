/**
 * Classification (pi-workflow-simulator#91; mechanism ADR #89 sections 2-3).
 *
 * Two questions are answered here, in this order, because the second depends on the
 * first: *what is the published contract surface* (derived from package.json's real
 * publish chain, not from a directory name), and *which legal category, if any, does a
 * finding belong to*.
 *
 * The published surface is derived so that a new export inside `contracts/` cannot
 * inherit legality from its address. Being in the barrel is the trigger for
 * CONTRACT_SURFACE_EXPANSION; it is never an exemption (#87 D3, #88 D3).
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { diagnostic } from "./errors.mjs";
import { moduleHasPrefix, normalizeModulePath } from "./identity.mjs";

/**
 * @param {string} file
 * @param {string} label
 */
function readJson(file, label) {
  if (!existsSync(file)) return { ok: false, reason: `${label} is missing` };
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    return { ok: false, reason: `${label} is not JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * `tsconfig.build.json` decides how a published path maps back to an authored module.
 * Defaults match the repository's real build (`rootDir: src`, `outDir: dist`).
 *
 * @param {string} root
 */
export function readBuildLayout(root) {
  const layout = { rootDir: "src", outDir: "dist" };
  const read = readJson(join(root, "tsconfig.build.json"), "tsconfig.build.json");
  if (read.ok === false) return layout;
  const options = read.value?.compilerOptions;
  if (typeof options?.rootDir === "string" && options.rootDir.length > 0) layout.rootDir = options.rootDir;
  if (typeof options?.outDir === "string" && options.outDir.length > 0) layout.outDir = options.outDir;
  return layout;
}

/**
 * @param {unknown} value
 * @param {string[]} into
 */
function collectTargets(value, into) {
  if (typeof value === "string") {
    into.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTargets(item, into);
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) collectTargets(item, into);
  }
}

/**
 * Resolve the audited public surface from `package.json`.
 *
 * Exact modules always belong to the surface. A barrel (`<dir>/index.ts`) also brings
 * its directory subtree, except at the source root: `src/index.ts` publishes itself,
 * not every module in the repository.
 *
 * @param {{ root: string }} options
 * @returns {{ ok: true, modules: string[], subtrees: string[] } | { ok: false, diagnostics: object[] }}
 */
export function resolveContractSurface({ root }) {
  const packageRead = readJson(join(root, "package.json"), "package.json");
  if (packageRead.ok === false) {
    return { ok: false, diagnostics: [diagnostic("CONTRACT_SURFACE_UNRESOLVED", packageRead.reason, { root })] };
  }
  const layout = readBuildLayout(root);
  /** @type {unknown[]} */
  const targets = [];
  if (packageRead.value !== null && typeof packageRead.value === "object") {
    if (packageRead.value.exports !== undefined) collectTargets(packageRead.value.exports, targets);
    if (packageRead.value.main !== undefined) collectTargets(packageRead.value.main, targets);
  }
  const prefix = `./${layout.outDir}/`;
  /** @type {Set<string>} */
  const modules = new Set();
  /** @type {Set<string>} */
  const subtrees = new Set();
  for (const target of targets) {
    if (typeof target !== "string") continue;
    if (!target.startsWith(prefix) || !target.endsWith(".js")) continue;
    let module;
    try {
      module = normalizeModulePath(`${layout.rootDir}/${target.slice(prefix.length, -3)}.ts`);
    } catch {
      continue;
    }
    modules.add(module);
    const dir = dirname(module);
    if (basename(module) === "index.ts" && normalizeModulePath(dir) !== normalizeModulePath(layout.rootDir)) {
      subtrees.add(`${dir}/`);
    }
  }
  if (modules.size === 0) {
    return {
      ok: false,
      diagnostics: [
        diagnostic("CONTRACT_SURFACE_UNRESOLVED", "package.json exports resolve to no authored module under the build rootDir", {
          root,
          outDir: layout.outDir,
          rootDir: layout.rootDir,
          targets: targets.filter((item) => typeof item === "string"),
        }),
      ],
    };
  }
  return { ok: true, modules: [...modules].sort(), subtrees: [...subtrees].sort() };
}

/**
 * @param {string} module
 * @param {{ modules: readonly string[], subtrees: readonly string[] }} surface
 */
function onContractSurface(module, surface) {
  if (surface.modules.includes(module)) return true;
  return surface.subtrees.some((subtree) => moduleHasPrefix(module, subtree));
}

/**
 * Assign one legal category per finding, carrying the finding itself so the diff has no
 * "unassigned finding" case to fall back on. Order is the contract:
 *
 * 1. audited public contract entry;
 * 2. audited exception;
 * 3. vendor parity (derived from the ADR/manifest prefix, never a hand whitelist);
 * 4. the actionable baseline (or an explicitly unclassified ledger record);
 * 5. the published surface, which makes an undeclared export a contract expansion;
 * 6. the frozen production cascade (#101): an export whose only consumers the production
 *    census itself reports as unused files, derived from the tree and enrolled by name;
 * 7. otherwise it is new - and a *new* export that satisfies the cascade derivation is
 *    named `cascade-expansion` instead of the generic `new`, so the growth of that class is
 *    a distinct, actionable failure rather than a rounding difference.
 *
 * @param {{
 *   findings: readonly object[],
 *   contract: readonly object[],
 *   exceptions: readonly object[],
 *   baseline: readonly object[],
 *   vendorParity: readonly object[],
 *   surface: { modules: readonly string[], subtrees: readonly string[] },
 *   cascade?: { records: Map<string, object>, candidates: Set<string> },
 * }} input
 */
export function classifyFindings(input) {
  const cascadeRecords = input.cascade?.records ?? new Map();
  const cascadeCandidates = input.cascade?.candidates ?? new Set();
  const contractIndex = new Map(input.contract.map((entry) => [entry.identity, entry]));
  const exceptionIndex = new Map(input.exceptions.map((entry) => [entry.identity, entry]));
  const baselineIndex = new Map(input.baseline.map((entry) => [entry.identity, entry]));
  /** @type {Map<string, { category: string, record?: object }>} */
  /** @type {Map<string, { category: string, finding: object, record?: object }>} */
  const assignments = new Map();
  for (const finding of input.findings) {
    const contract = contractIndex.get(finding.identity);
    if (contract !== undefined) {
      assignments.set(finding.identity, { category: "public-contract", finding, record: contract });
      continue;
    }
    const exception = exceptionIndex.get(finding.identity);
    if (exception !== undefined) {
      assignments.set(finding.identity, { category: "exception", finding, record: exception });
      continue;
    }
    const vendor = input.vendorParity.find((entry) => moduleHasPrefix(finding.module, entry.modulePrefix));
    if (vendor !== undefined) {
      assignments.set(finding.identity, { category: "vendor-parity", finding, record: vendor });
      continue;
    }
    const record = baselineIndex.get(finding.identity);
    if (record !== undefined) {
      assignments.set(finding.identity, {
        category: record.classification === "unclassified" ? "unclassified" : "actionable",
        finding,
        record,
      });
      continue;
    }
    if (onContractSurface(finding.module, input.surface)) {
      assignments.set(finding.identity, { category: "contract-expansion", finding });
      continue;
    }
    const cascadeRecord = cascadeRecords.get(finding.identity);
    if (cascadeRecord !== undefined) {
      assignments.set(finding.identity, { category: "cascade", finding, record: cascadeRecord });
      continue;
    }
    if (cascadeCandidates.has(finding.identity)) {
      assignments.set(finding.identity, { category: "cascade-expansion", finding });
      continue;
    }
    assignments.set(finding.identity, { category: "new", finding });
  }
  return assignments;
}
