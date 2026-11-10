/**
 * Parsing half of the consumer census (lane B5, pi-workflow-simulator#22 item 3;
 * WCN D2/D3, review P1-1).
 *
 * A census is only as honest as its edges, so this module derives them from the
 * disk instead of from a list:
 *
 * - the domain is every authored file (`readdirSync` recursion, every extension
 *   Node loads; `.d.ts` is not a value consumer);
 * - every specifier is resolved to a real path: `path.resolve` plus extension
 *   probing for relative ones, `import.meta.resolve` for bare ones. (Node 24
 *   ignores the experimental `parent` argument of `import.meta.resolve`, so a
 *   relative specifier is resolved here instead of delegated.)
 * - the AST is read, not the text: a comment or a string that mentions a call is
 *   not an edge and not a use.
 *
 * `predicates-census-scan.ts` builds the re-export graph and the consumer rows on
 * top of these facts; the split keeps each module below the size warning.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { parse } from "acorn";
import { isNode, walk, type AstNode } from "../guards/ast.ts";

const LOADED_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
const TYPESCRIPT_EXTENSIONS = new Set([".ts", ".mts", ".cts"]);
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "coverage"]);
const PROBES = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"];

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
  /** Exact source of every non-literal dynamic-import specifier. */
  readonly computedSpecifiers: readonly string[];
  readonly error?: string;
}

export const posix = (path: string): string => path.split(sep).join("/");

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

export function parseSource(root: string, file: string): ParsedModule {
  const source = readFileSync(join(root, file), "utf8");
  const empty = { file, imports: [], reexports: [], localExports: [], references: new Set<string>(), memberAccess: new Set<string>(), unresolved: [], computedSpecifiers: [] };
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
  const resolveSpecifier = (specifier: string | null): string | null => {
    if (specifier === null) return null;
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
  const computedSpecifiers: string[] = [];
  const dynamicSource = (node: AstNode): void => {
    const specifier = literal(node["source"]);
    dynamicSpecifiers.push(specifier);
    if (specifier === null && isNode(node["source"])) {
      // Type stripping preserves byte offsets, so this is the authored expression.
      computedSpecifiers.push(source.slice(node["source"].start, node["source"].end));
    }
  };
  walk(program, (node) => {
    if (node.type === "ImportExpression") dynamicSource(node);
    else if (node.type === "CallExpression" && isNode(node["callee"]) && node["callee"].type === "Import") {
      const argument = nodes(node["arguments"])[0];
      if (argument !== undefined) dynamicSource({ type: "ImportExpression", start: node.start, end: node.end, source: argument });
    }
  });
  for (const specifier of dynamicSpecifiers) {
    imports.push({ specifier: specifier ?? "<computed>", target: resolveSpecifier(specifier), bindings: [], namespaceLocal: null, dynamic: true });
  }
  return { file, imports, reexports, localExports, references, memberAccess, unresolved, computedSpecifiers };
}
