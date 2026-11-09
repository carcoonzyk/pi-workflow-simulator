/**
 * Consumer census engine for the shared pure predicates (lane B5,
 * pi-workflow-simulator#22 item 3; WCN D2/D3, review P1-1).
 *
 * The first version of the census proved itself escapable: it hard-coded
 * `scenarios/r5` + `scenarios/r6` as the domain and matched the literal string
 * `"../../src/checks/predicates.ts"`, so a consumer one directory deeper, or in
 * the next scenario directory, was never counted. A census has to derive its
 * domain and its edges from the tree, not from the paragraph describing the
 * ticket. This engine therefore:
 *
 * - walks the whole authored tree (every extension Node loads; `.d.ts` is not a
 *   value consumer), so the domain is a fact about the disk, not a list here;
 * - resolves every specifier to a real path - `path.resolve` plus extension
 *   probing for relative ones, `import.meta.resolve` for bare ones - so the depth
 *   of a relative import cannot change whether it is seen. (Node 24's
 *   `import.meta.resolve` ignores its experimental `parent` argument, which is why
 *   relative specifiers are resolved here instead of delegated.)
 * - follows re-export chains (`export { x } from`, `export * from`,
 *   `export * as ns from`, and `export { local }` of an imported binding), so a
 *   consumer behind a barrel is still a consumer;
 * - reads the AST, not the text: a comment or a string that merely mentions
 *   `sameCwd(` is not a use - the old backward axis could be turned green by
 *   adding such a comment after deleting the call.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { parse } from "acorn";
import { isNode, walk, type AstNode } from "../guards/ast.ts";

/** At least one repository has a "whole module" consumer: `import * as p`. */
const WHOLE_MODULE = "*";
const LOADED_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
const TYPESCRIPT_EXTENSIONS = new Set([".ts", ".mts", ".cts"]);
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "coverage"]);
const PROBES = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"];

/** One registered (predicate, consumer file) row. `"*"` means the whole module. */
export interface ConsumerSite {
  readonly predicate: string;
  readonly file: string;
}

interface ImportEdge {
  readonly specifier: string;
  readonly target: string | null;
  readonly bindings: readonly { readonly source: string; readonly local: string }[];
  readonly namespaceLocal: string | null;
  readonly dynamic: boolean;
}

interface ReexportEdge {
  readonly specifier: string;
  readonly target: string | null;
  readonly mode: "named" | "all" | "namespace";
  readonly names: readonly { readonly source: string; readonly exported: string }[];
  readonly namespaceName: string | null;
}

interface ParsedModule {
  readonly file: string;
  readonly imports: readonly ImportEdge[];
  readonly reexports: readonly ReexportEdge[];
  readonly localExports: readonly { readonly local: string; readonly exported: string }[];
  readonly references: ReadonlySet<string>;
  readonly memberAccess: ReadonlySet<string>;
  /** Relative specifiers that do not resolve: always a finding. */
  readonly unresolved: readonly string[];
  /** Specifiers that are not static strings; counted so no site can be silent. */
  readonly computed: number;
  readonly error?: string;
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
  readonly computed: number;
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

const posix = (path: string): string => path.split(sep).join("/");

function isFile(absolute: string): boolean {
  try {
    return statSync(absolute).isFile();
  } catch {
    return false;
  }
}

/** Every authored file under `root`, sorted repo-relative POSIX paths. */
export function authoredFiles(root: string): string[] {
  const found: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name.endsWith(".d.ts") || !LOADED_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      found.push(posix(relative(root, absolute)));
    }
  };
  visit(root);
  return found.sort();
}

/** Real path of a specifier, or `null` when it points outside this repository. */
function resolveTarget(root: string, fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) {
    if (specifier.startsWith("node:")) return null;
    try {
      const url = import.meta.resolve(specifier);
      if (!url.startsWith("file:")) return null;
      const absolute = fileURLToPath(url);
      const path = relative(root, absolute);
      return path.startsWith("..") ? null : posix(path);
    } catch {
      return null;
    }
  }
  const base = resolve(root, dirname(fromFile), specifier);
  const extension = extname(base).toLowerCase();
  const candidates = extension === ""
    ? [...PROBES.map((suffix) => `${base}${suffix}`), ...PROBES.map((suffix) => join(base, `index${suffix}`)), base]
    : extension === ".js" || extension === ".mjs" || extension === ".cjs"
      ? [base, `${base.slice(0, -extension.length)}.ts`]
      : [base];
  for (const candidate of candidates) {
    if (!isFile(candidate)) continue;
    const path = relative(root, candidate);
    if (path.startsWith("..")) return null;
    return posix(path);
  }
  return null;
}

function literal(node: unknown): string | null {
  if (!isNode(node) || node.type !== "Literal") return null;
  const value = node["value"];
  return typeof value === "string" ? value : null;
}

function nameOf(node: unknown): string | null {
  if (!isNode(node)) return null;
  const name = node.type === "Identifier" ? node["name"] : node["value"];
  return typeof name === "string" ? name : null;
}

const nodes = (value: unknown): AstNode[] => (Array.isArray(value) ? value.filter(isNode) : []);

function isFunctionLike(type: string): boolean {
  return type === "FunctionDeclaration" || type === "FunctionExpression" || type === "ArrowFunctionExpression";
}

/** A value reference: not a property key, a member name, a label or a binding id. */
function isReference(node: AstNode, parent: AstNode | null): boolean {
  if (parent === null) return true;
  const type = parent.type;
  if (type.startsWith("Import") || type.startsWith("Export")) return false;
  if (type === "MemberExpression") return parent["property"] !== node || parent["computed"] === true;
  if (type === "Property") return parent["value"] === node || parent["shorthand"] === true || parent["computed"] === true;
  if (type === "VariableDeclarator") return parent["id"] !== node;
  if (type === "MethodDefinition" || type === "PropertyDefinition") return parent["key"] !== node || parent["computed"] === true;
  if (isFunctionLike(type) || type === "ClassDeclaration" || type === "ClassExpression") {
    return parent["id"] !== node && !nodes(parent["params"]).includes(node);
  }
  return type !== "LabeledStatement" && type !== "BreakStatement" && type !== "ContinueStatement";
}

function collectReferences(
  node: AstNode,
  parent: AstNode | null,
  references: Set<string>,
  memberAccess: Set<string>,
): void {
  if (node.type === "MemberExpression" && node["computed"] !== true) {
    const object = node["object"];
    const property = node["property"];
    const objectName = isNode(object) && object.type === "Identifier" ? object["name"] : null;
    const propertyName = isNode(property) && property.type === "Identifier" ? property["name"] : null;
    if (typeof objectName === "string" && typeof propertyName === "string") memberAccess.add(`${objectName}.${propertyName}`);
  }
  if (node.type === "Identifier") {
    const name = node["name"];
    if (typeof name === "string" && isReference(node, parent)) references.add(name);
    return;
  }
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    const value = node[key];
    // Braces matter: without them the `else` binds to the inner `if`, and every
    // non-array child (a declaration, an operand, an import specifier) is skipped.
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) collectReferences(item, node, references, memberAccess);
    } else if (isNode(value)) {
      collectReferences(value, node, references, memberAccess);
    }
  }
}

function parseSource(root: string, file: string): ParsedModule {
  const source = readFileSync(join(root, file), "utf8");
  const empty = { file, imports: [], reexports: [], localExports: [], references: new Set<string>(), memberAccess: new Set<string>(), unresolved: [], computed: 0 };
  let text = source;
  try {
    if (TYPESCRIPT_EXTENSIONS.has(extname(file).toLowerCase())) text = stripTypeScriptTypes(source, { mode: "strip" });
  } catch (error) {
    return { ...empty, error: error instanceof Error ? error.message : String(error) };
  }
  let program: AstNode;
  try {
    // Scenario targets are function bodies (they `return` at top level), so the
    // one grammar covers both module-level and script-level authored files.
    program = parse(text, { ecmaVersion: "latest", sourceType: "module", allowReturnOutsideFunction: true }) as unknown as AstNode;
  } catch (error) {
    return { ...empty, error: error instanceof Error ? error.message : String(error) };
  }
  const imports: ImportEdge[] = [];
  const reexports: ReexportEdge[] = [];
  const localExports: { local: string; exported: string }[] = [];
  const unresolved: string[] = [];
  let computed = 0;
  const resolveSpecifier = (specifier: string | null): string | null => {
    if (specifier === null) {
      // A computed specifier is not static evidence: the census counts the site
      // instead of assuming it cannot reach the predicates.
      computed += 1;
      return null;
    }
    const target = resolveTarget(root, file, specifier);
    if (target === null && specifier.startsWith(".")) unresolved.push(specifier);
    return target;
  };
  for (const statement of nodes(program["body"])) {
    if (statement.type === "ImportDeclaration") {
      const specifier = literal(statement["source"]);
      const bindings: { source: string; local: string }[] = [];
      let namespaceLocal: string | null = null;
      for (const spec of nodes(statement["specifiers"])) {
        if (spec.type === "ImportNamespaceSpecifier") namespaceLocal = nameOf(spec["local"]);
        else {
          const source = spec.type === "ImportDefaultSpecifier" ? "default" : nameOf(spec["imported"]);
          const local = nameOf(spec["local"]);
          if (source !== null && local !== null) bindings.push({ source, local });
        }
      }
      imports.push({ specifier: specifier ?? "<computed>", target: resolveSpecifier(specifier), bindings, namespaceLocal, dynamic: false });
    } else if (statement.type === "ExportNamedDeclaration") {
      const pairs = nodes(statement["specifiers"]).map((spec) => ({ source: nameOf(spec["local"]), exported: nameOf(spec["exported"]) }));
      const names = pairs.filter((pair): pair is { source: string; exported: string } => pair.source !== null && pair.exported !== null);
      const specifier = literal(statement["source"]);
      if (specifier === null && !isNode(statement["source"])) {
        for (const pair of names) localExports.push({ local: pair.source, exported: pair.exported });
      } else {
        reexports.push({ specifier: specifier ?? "<computed>", target: resolveSpecifier(specifier), mode: "named", names, namespaceName: null });
      }
    } else if (statement.type === "ExportAllDeclaration") {
      const specifier = literal(statement["source"]);
      const exported = nameOf(statement["exported"]);
      reexports.push({
        specifier: specifier ?? "<computed>",
        target: resolveSpecifier(specifier),
        mode: exported === null ? "all" : "namespace",
        names: [],
        namespaceName: exported,
      });
    }
  }
  const references = new Set<string>();
  const memberAccess = new Set<string>();
  collectReferences(program, null, references, memberAccess);
  const dynamicSpecifiers: (string | null)[] = [];
  walk(program, (node) => {
    if (node.type === "ImportExpression") dynamicSpecifiers.push(literal(node["source"]));
    else if (node.type === "CallExpression" && isNode(node["callee"]) && node["callee"].type === "Import") {
      dynamicSpecifiers.push(literal(nodes(node["arguments"])[0]));
    }
  });
  for (const specifier of dynamicSpecifiers) {
    imports.push({ specifier: specifier ?? "<computed>", target: resolveSpecifier(specifier), bindings: [], namespaceLocal: null, dynamic: true });
  }
  return { file, imports, reexports, localExports, references, memberAccess, unresolved, computed };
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
      computed: module.computed,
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
