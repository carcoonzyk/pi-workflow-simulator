/**
 * Consumer census for the shared pure predicates (lane B5,
 * pi-workflow-simulator#22 item 3; WCN D2/D3, review P1-1).
 *
 * The first version of the census proved itself escapable: it hard-coded
 * `scenarios/r5` + `scenarios/r6` as the domain and matched the literal string
 * `"../../src/checks/predicates.ts"`, so a consumer one directory deeper, or in
 * the next scenario directory, was never counted. A census has to derive its
 * domain and its edges from the tree, not from the paragraph describing the
 * ticket. `predicates-census-parse.ts` supplies the domain and the resolved
 * edges; this module reconciles them:
 *
 * - follows re-export chains (`export { x } from`, `export * from`,
 *   `export * as ns from`, and `export { local }` of an imported binding), so a
 *   consumer behind a barrel is still a consumer;
 * - counts a namespace binding only when the module (or a barrel exporting all of
 *   it) is what it holds, and proves the whole-module row by a member access;
 * - reports unregistered consumers, stale rows and rows with no code use, so the
 *   registry cannot be turned green by deleting a call and leaving a comment.
 */

import { authoredFiles, parseSource, posix } from "./predicates-census-parse.ts";

/** At least one repository has a "whole module" consumer: `import * as p`. */
const WHOLE_MODULE = "*";

/** One registered (predicate, consumer file) row. `"*"` means the whole module. */
export interface ConsumerSite {
  readonly predicate: string;
  readonly file: string;
}

/** What one file does with the predicate module, after barrels are resolved. */
export interface ModuleFacts {
  readonly file: string;
  readonly obtained: readonly string[];
  readonly reexports: readonly string[];
  readonly wholeModule: boolean;
  readonly dynamicImport: boolean;
  /** Imported bindings that hold a namespace object, and the predicates it reaches. */
  readonly namespaces: ReadonlyMap<string, ReadonlySet<string>>;
  /** Names this file re-exports as a namespace (`export * as ns from ...`). */
  readonly reexportedNamespaces: ReadonlyMap<string, ReadonlySet<string>>;
  readonly references: ReadonlySet<string>;
  readonly memberAccess: ReadonlySet<string>;
  readonly unresolved: readonly string[];
  readonly computedSpecifiers: readonly string[];
}

export interface CensusScan {
  readonly files: readonly string[];
  readonly facts: readonly ModuleFacts[];
  readonly consumers: readonly { readonly file: string; readonly predicates: readonly string[] }[];
  readonly parseFailures: readonly { readonly file: string; readonly error: string }[];
}

interface ExportTable {
  readonly named: Map<string, string>;
  /** Exported namespace name -> the predicates that namespace reaches. */
  readonly namespaces: Map<string, ReadonlySet<string>>;
  exportsAll: boolean;
}

function emptyTable(): ExportTable {
  return { named: new Map(), namespaces: new Map(), exportsAll: false };
}

/** Walks the tree, resolves every edge and reconciles barrels into consumer rows. */
export function scanConsumers(input: { readonly root: string; readonly predicates: string; readonly exported: readonly string[] }): CensusScan {
  const predicates = posix(input.predicates);
  const exported = [...new Set(input.exported)].sort();
  const exportedSet = new Set(exported);
  const files = authoredFiles(input.root);
  const parsed = files.map((file) => parseSource(input.root, file));
  const tables = new Map(parsed.map((module) => [module.file, emptyTable()]));
  const localBindings = new Map<string, Map<string, { target: string; source: string | null }>>();
  for (const module of parsed) {
    const bindings = new Map<string, { target: string; source: string | null }>();
    for (const edge of module.imports) {
      if (edge.target === null || edge.dynamic) continue;
      if (edge.namespaceLocal !== null) bindings.set(edge.namespaceLocal, { target: edge.target, source: null });
      for (const binding of edge.bindings) bindings.set(binding.local, { target: edge.target, source: binding.source });
    }
    localBindings.set(module.file, bindings);
  }
  const all = new Set(exported);
  /** Every predicate a namespace exported by `target` can reach, or null when none. */
  const namespaceReach = (target: string, table: ExportTable | undefined): ReadonlySet<string> | null => {
    if (target === predicates) return all;
    if (table === undefined) return null;
    if (table.exportsAll) return all;
    return table.named.size === 0 ? null : new Set(table.named.values());
  };
  /** The predicate a name imported from `target` stands for, if any. */
  const origin = (target: string, source: string): string | null => {
    if (target === predicates) return exportedSet.has(source) ? source : null;
    if (source === WHOLE_MODULE) return null;
    const table = tables.get(target);
    if (table === undefined) return null;
    const named = table.named.get(source);
    if (named !== undefined) return named;
    // An export-star barrel makes every exported predicate reachable by name.
    return table.exportsAll && exportedSet.has(source) ? source : null;
  };
  for (let round = 0; round < files.length + 8; round += 1) {
    let changed = false;
    const grow = (file: string, mutate: (table: ExportTable) => void): void => {
      const table = tables.get(file);
      if (table === undefined) return;
      const signature = (): string =>
        `${table.exportsAll}:${table.named.size}:${[...table.namespaces.values()].reduce((total, reach) => total + reach.size, 0)}`;
      const before = signature();
      mutate(table);
      if (signature() !== before) changed = true;
    };
    for (const module of parsed) {
      for (const edge of module.reexports) {
        if (edge.target === null) continue;
        const target = tables.get(edge.target);
        if (edge.mode === "all") {
          grow(module.file, (table) => {
            if (edge.target === predicates || target?.exportsAll === true) table.exportsAll = true;
            for (const [name, predicate] of target?.named ?? []) table.named.set(name, predicate);
          });
        } else if (edge.mode === "named") {
          for (const pair of edge.names) {
            const predicate = origin(edge.target, pair.source);
            if (predicate !== null) grow(module.file, (table) => table.named.set(pair.exported, predicate));
          }
        } else if (edge.mode === "namespace") {
          const namespaceName = edge.namespaceName;
          const reach = namespaceReach(edge.target, target);
          if (namespaceName !== null && reach !== null) grow(module.file, (table) => table.namespaces.set(namespaceName, reach));
        }
      }
      for (const local of module.localExports) {
        const binding = localBindings.get(module.file)?.get(local.local);
        if (binding === undefined) continue;
        if (binding.source === null) {
          const reach = namespaceReach(binding.target, tables.get(binding.target));
          if (reach !== null) grow(module.file, (table) => table.namespaces.set(local.exported, reach));
        } else {
          const predicate = origin(binding.target, binding.source);
          if (predicate !== null) grow(module.file, (table) => table.named.set(local.exported, predicate));
        }
      }
    }
    if (!changed) break;
  }
  const facts: ModuleFacts[] = [];
  const consumers: { file: string; predicates: string[] }[] = [];
  for (const module of parsed) {
    const obtained = new Set<string>();
    const namespaces = new Map<string, Set<string>>();
    const table = tables.get(module.file) ?? emptyTable();
    const reexported = new Set(table.named.values());
    if (table.exportsAll) for (const name of exported) reexported.add(name);
    const reexportedNamespaces = new Map(table.namespaces);
    const reexportedPartial = [...reexportedNamespaces.values()]
      .filter((reach) => reach.size !== exported.length)
      .flatMap((reach) => [...reach]);
    let wholeModule = [...reexportedNamespaces.values()].some((reach) => reach.size === exported.length);
    let dynamicImport = false;
    for (const edge of module.imports) {
      if (edge.target === null) continue;
      const target = tables.get(edge.target);
      if (edge.dynamic) {
        if (edge.target === predicates || (target?.named.size ?? 0) > 0) {
          dynamicImport = true;
          wholeModule = true;
        }
        continue;
      }
      if (edge.namespaceLocal !== null) {
        const reach = namespaceReach(edge.target, target);
        if (reach !== null) {
          namespaces.set(edge.namespaceLocal, new Set(reach));
          if (reach.size === exported.length) wholeModule = true;
          else for (const name of reach) obtained.add(name);
        }
      }
      for (const binding of edge.bindings) {
        const importedNamespace = tables.get(edge.target)?.namespaces.get(binding.source);
        if (importedNamespace !== undefined) {
          // `export * as ns from "<the module>"`, imported by name: the local is a namespace.
          namespaces.set(binding.local, new Set(importedNamespace));
          if (importedNamespace.size === exported.length) wholeModule = true;
          else for (const name of importedNamespace) obtained.add(name);
          continue;
        }
        const predicate = origin(edge.target, binding.source);
        if (predicate !== null) obtained.add(predicate);
      }
    }
    facts.push({
      file: module.file,
      obtained: [...obtained].sort(),
      reexports: [...reexported].sort(),
      wholeModule,
      dynamicImport,
      namespaces,
      reexportedNamespaces,
      references: module.references,
      memberAccess: module.memberAccess,
      unresolved: module.unresolved,
      computedSpecifiers: module.computedSpecifiers,
    });
    const row = new Set([...obtained, ...reexported, ...reexportedPartial]);
    if (wholeModule) row.add(WHOLE_MODULE);
    if (row.size > 0) consumers.push({ file: module.file, predicates: [...row].sort() });
  }
  return {
    files,
    facts,
    consumers,
    parseFailures: parsed.filter((module) => module.error !== undefined).map((module) => ({ file: module.file, error: module.error ?? "" })),
  };
}

const factsByFile = (scan: CensusScan): Map<string, ModuleFacts> => new Map(scan.facts.map((fact) => [fact.file, fact]));

/** Consumers the registry does not describe, and rows the tree does not back. */
export function forwardFindings(registry: readonly ConsumerSite[], scan: CensusScan): string[] {
  const findings: string[] = [];
  const seen = new Set<string>();
  for (const row of registry) {
    const key = `${row.file}\u0000${row.predicate}`;
    if (seen.has(key)) findings.push(`${row.file}: ${row.predicate} is registered twice; a duplicated row is not a census`);
    seen.add(key);
  }
  for (const consumer of scan.consumers) {
    const registered = new Set(registry.filter((row) => row.file === consumer.file).map((row) => row.predicate));
    const missing = consumer.predicates.filter((name) => !registered.has(name));
    const extra = [...registered].filter((name) => !consumer.predicates.includes(name));
    if (missing.length > 0) findings.push(`${consumer.file}: unregistered consumer of ${missing.join(", ")}`);
    if (extra.length > 0) findings.push(`${consumer.file}: registered consumer of ${extra.join(", ")} but the file does not import it`);
  }
  const scanned = new Set(scan.consumers.map((consumer) => consumer.file));
  for (const row of registry) {
    if (!scanned.has(row.file)) findings.push(`${row.file}: registered as a ${row.predicate} consumer but the file does not import the module`);
  }
  return findings;
}

/** Every row must still take the predicate *and* use it in code (or re-export it). */
export function backwardFindings(registry: readonly ConsumerSite[], scan: CensusScan): string[] {
  const facts = factsByFile(scan);
  const findings: string[] = [];
  for (const row of registry) {
    const fact = facts.get(row.file);
    if (fact === undefined) {
      findings.push(`${row.file}: registered but not scanned`);
      continue;
    }
    if (row.predicate === WHOLE_MODULE) {
      if (!fact.wholeModule) findings.push(`${row.file}: registered as a whole-module consumer but it imports individual predicates only`);
      else if (
        !fact.dynamicImport &&
        fact.reexportedNamespaces.size === 0 &&
        ![...fact.namespaces.keys()].some((local) => fact.references.has(local))
      ) {
        findings.push(`${row.file}: imports the module namespace but never references it in code`);
      }
      continue;
    }
    if (!fact.obtained.includes(row.predicate) && !fact.reexports.includes(row.predicate)) {
      findings.push(`${row.file}: registered as a ${row.predicate} consumer but the import edge no longer carries it`);
      continue;
    }
    const memberUse = [...fact.namespaces.entries()].some(
      ([local, reachable]) => reachable.has(row.predicate) && fact.memberAccess.has(`${local}.${row.predicate}`),
    );
    if (!fact.reexports.includes(row.predicate) && !memberUse && !fact.references.has(row.predicate)) {
      findings.push(`${row.file}: imports ${row.predicate} but never uses it in code; a comment or a string is not a use`);
    }
  }
  return findings;
}
