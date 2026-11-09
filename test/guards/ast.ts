import { stripTypeScriptTypes } from "node:module";
import { extname } from "node:path";
import { parse } from "acorn";

/**
 * Minimal AST layer shared by the source guards: node access, a type-agnostic
 * walk, and constant folding for module specifiers.
 *
 * acorn cannot parse TypeScript, so `.ts`/`.mts`/`.cts` sources are type-stripped
 * by Node first. `mode: "strip"` blanks types to whitespace instead of deleting
 * them, which keeps every byte offset and line number of the authored file; the
 * repo's `erasableSyntaxOnly` setting guarantees the stripper accepts every
 * authored `.ts` file.
 *
 * The layer reads a small structural subset of the tree instead of acorn's
 * per-grammar node unions, so the rules below stay readable.
 */
export interface AstNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly loc?: { readonly start: { readonly line: number } };
  readonly [key: string]: unknown;
}

/** Extensions Node 24 loads natively — this is the authored domain, not a subset. */
export const SCANNED_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);

/** Extensions carrying TypeScript syntax that must be stripped before parsing. */
export const TYPESCRIPT_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".mts", ".cts"]);

/** A source the guard could not parse; the caller turns it into a finding. */
export interface ParseFailure {
  readonly error: string;
}

export function isNode(value: unknown): value is AstNode {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { type?: unknown; start?: unknown };
  return typeof candidate.type === "string" && typeof candidate.start === "number";
}

export function walk(node: AstNode, visit: (node: AstNode) => void): void {
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walk(item, visit);
    } else if (isNode(value)) {
      walk(value, visit);
    }
  }
}

export function parseModule(source: string, file: string): AstNode | ParseFailure {
  let text = source;
  if (TYPESCRIPT_EXTENSIONS.has(extname(file).toLowerCase())) {
    try {
      // Node prints a one-shot ExperimentalWarning for this API; it is left
      // visible on purpose rather than suppressed inside a gate.
      text = stripTypeScriptTypes(source, { mode: "strip" });
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
  try {
    // `.cjs` is CommonJS in Node, but its statements parse in module mode too, so
    // one grammar covers the whole domain. Top-level await stays valid.
    return parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true }) as unknown as AstNode;
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Folds a module specifier to a literal string. Returns null when the value is
 * only known at runtime — callers treat that as an unauditable finding and fail
 * closed. Only module-level `const` bindings are followed; a function-scoped
 * alias stays unresolved rather than guessing.
 */
export function staticString(value: unknown, bindings: ReadonlyMap<string, AstNode>, depth = 0): string | null {
  if (depth > 8 || !isNode(value)) return null;
  if (value.type === "Literal") {
    const literal = value["value"];
    return typeof literal === "string" ? literal : null;
  }
  if (value.type === "TemplateLiteral") {
    const expressions = value["expressions"];
    const quasis = value["quasis"];
    if (Array.isArray(expressions) && expressions.length > 0) return null;
    if (!Array.isArray(quasis) || quasis.length !== 1) return null;
    const quasi = quasis[0] as { readonly value?: { readonly cooked?: unknown } } | undefined;
    const cooked = quasi?.value?.cooked;
    return typeof cooked === "string" ? cooked : null;
  }
  if (value.type === "BinaryExpression") {
    if (value["operator"] !== "+") return null;
    const left = staticString(value["left"], bindings, depth + 1);
    const right = staticString(value["right"], bindings, depth + 1);
    return left === null || right === null ? null : `${left}${right}`;
  }
  if (value.type === "Identifier") {
    const name = value["name"];
    if (typeof name !== "string") return null;
    const binding = bindings.get(name);
    if (binding === undefined || binding === value) return null;
    return staticString(binding, bindings, depth + 1);
  }
  return null;
}

/** Module-level `const name = <expr>` map used by `staticString` alias folding. */
export function topLevelConstants(program: AstNode): Map<string, AstNode> {
  const bindings = new Map<string, AstNode>();
  const body = program["body"];
  if (!Array.isArray(body)) return bindings;
  for (const statement of body) {
    if (!isNode(statement) || statement.type !== "VariableDeclaration" || statement["kind"] !== "const") continue;
    const declarations = statement["declarations"];
    if (!Array.isArray(declarations)) continue;
    for (const declarator of declarations) {
      if (!isNode(declarator) || declarator.type !== "VariableDeclarator") continue;
      const id = declarator["id"];
      const init = declarator["init"];
      if (!isNode(id) || id.type !== "Identifier" || !isNode(init)) continue;
      const name = id["name"];
      if (typeof name === "string") bindings.set(name, init);
    }
  }
  return bindings;
}

/** Property name of a member expression, folding `obj["fe" + "tch"]` too. */
export function memberName(member: AstNode, bindings: ReadonlyMap<string, AstNode>): string | null {
  const property = member["property"];
  if (member["computed"] === true) return staticString(property, bindings);
  if (!isNode(property) || property.type !== "Identifier") return null;
  const name = property["name"];
  return typeof name === "string" ? name : null;
}
