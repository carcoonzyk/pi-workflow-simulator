import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { loadVendorManifest } from "../../src/vendor/manifest.ts";
import { declaredHeader, parseTransformedRegion } from "../vendor/provenance.ts";
import {
  SCANNED_EXTENSIONS,
  isNode,
  memberName,
  parseModule,
  staticString,
  topLevelConstants,
  walk,
  type AstNode,
} from "./ast.ts";

/**
 * Detector for the no-real-dispatch guard.
 *
 * The rules inspect *module specifiers* and *global references* structurally, so a
 * comment or a manifest path that merely mentions "pi-subagents" is not a
 * violation while a real import of it is. The previous version matched them with
 * hand-written regular expressions, which the layout every formatter emits for a
 * multi-name import (`import {\n  execSync,\n} from "node:child_process"`) slipped
 * past entirely, and which only looked at `.ts` files. This version parses the
 * authored surface instead:
 *
 * - the domain is every extension Node loads without a transform, from `ast.ts`,
 *   plus the authored regions *inside* the vendored tree (a declared import header
 *   and a `role: "authored"` entry), whose boundaries come from the manifest rule
 *   rather than from a line number guessed here (review B1 / WCN-P3);
 * - specifiers that are not statically resolvable are findings, not passes: an
 *   `import(m)` the scanner cannot read is an audit hole;
 * - module references are also detected when laundered through
 *   `globalThis["fetch"]`, string concatenation, a module-level `const` alias or
 *   `process.getBuiltinModule(...)`.
 *
 * The scanner is exported separately from the test so the guard can prove itself
 * non-vacuous with synthetic positive controls.
 */
export interface DispatchFinding {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly detail: string;
}

/**
 * The verbatim upstream tree: its *body* is copied bytes, not authored code, so it
 * is out of the whole-file domain. Its declared import headers and its
 * `role: "authored"` entries are authored bytes and are scanned as regions
 * (`authoredRegions`), which is the difference between "the tree is exempt" and
 * "the tree's upstream body is exempt".
 */
const EXCLUDED_TREE = "vendor/pi-subagents";

/**
 * The one declared site allowed to import a module whose specifier is only known
 * at runtime (lane B2, pi-workflow-simulator#20 item 2).
 *
 * The rule this exemption bends exists for a good reason: an unauditable specifier
 * could name `pi-subagents` or `node:child_process`. A CLI, however, has exactly one
 * legitimate runtime specifier - the scenario file the user named. Widening the
 * domain instead (a loader under `bin/`) is the "scan domain ⊊ production domain"
 * defect WCN-P3 removed, so the single site is pinned on three coordinates: the
 * file, the top-level function, and the parameter the specifier must be.
 *
 * The exemption is narrow by construction: everything else in the same file keeps
 * the full rule set, a second dynamic import there is still a finding, and a static
 * forbidden specifier is still reported even inside the declared function.
 */
export interface ScenarioLoaderSite {
  /** Repository-relative POSIX path of the one file allowed to do it. */
  readonly file: string;
  /** Top-level function declaration the import must live in. */
  readonly declaration: string;
  /** Parameter whose bare identifier must be the whole specifier expression. */
  readonly parameter: string;
}

export const SCENARIO_LOADER_SITES: readonly ScenarioLoaderSite[] = [
  // Empty on purpose since pi-workflow-simulator#68: the scenario-module loader was
  // deleted (its ESM cache was defect #36), so there is no legitimate runtime
  // specifier left. The list stays so that re-introducing one has to widen a named,
  // reviewed declaration instead of slipping past the scanner.
];

/** Specifiers that would let authored code reach a real process or the upstream extension. */
const FORBIDDEN_SPECIFIERS: readonly { readonly rule: string; readonly pattern: RegExp }[] = [
  { rule: "child-process", pattern: /^(?:node:)?child_process$/ },
  { rule: "http-client", pattern: /^(?:node:)?(?:http|https|net|dgram|tls)$/ },
  { rule: "host-extension", pattern: /^@earendil-works\// },
  { rule: "upstream-package", pattern: /^pi-subagents(?:\/|$)/ },
  // `createRequire()` and `node:vm` are the only ways to turn a runtime string
  // into one of the specifiers above, so the enablers are banned as well.
  { rule: "dispatch-enabler", pattern: /^(?:node:)?(?:module|vm)$/ },
];

/** Network primitives reachable through a global object instead of an import. */
const NETWORK_GLOBALS: ReadonlySet<string> = new Set(["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]);
/** Global objects that expose the network primitives above. */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(["globalThis", "window", "global", "self"]);

export function forbiddenSpecifier(specifier: string): { rule: string } | null {
  for (const forbidden of FORBIDDEN_SPECIFIERS) {
    if (forbidden.pattern.test(specifier)) return { rule: forbidden.rule };
  }
  return null;
}

interface ScanContext {
  readonly bindings: ReadonlyMap<string, AstNode>;
  readonly report: (node: AstNode, rule: string, detail: string) => void;
  /** `import()` nodes the declared loader sites cover; every other one is a finding. */
  readonly loaderImports: ReadonlySet<AstNode>;
}

/**
 * Top-level `function name() {}` declaration, or null.
 *
 * `export function` / `export default function` wrap the declaration, so the export
 * statement is unwrapped first: the loader site is exported on purpose (the CLI
 * calls it), and a lookup that only saw bare declarations would silently find
 * nothing and turn the exemption into a false negative for every real caller.
 */
function functionDeclaration(program: AstNode, name: string): AstNode | null {
  const body = program["body"];
  if (!Array.isArray(body)) return null;
  for (const statement of body) {
    if (!isNode(statement)) continue;
    const declaration =
      statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration" ? statement["declaration"] : statement;
    if (!isNode(declaration) || declaration.type !== "FunctionDeclaration") continue;
    const id = declaration["id"];
    if (isNode(id) && id["name"] === name) return declaration;
  }
  return null;
}

/** Plain identifier parameters (the tree is parsed after type stripping). */
function parameterNames(declaration: AstNode): ReadonlySet<string> {
  const parameters = declaration["params"];
  const names = new Set<string>();
  if (!Array.isArray(parameters)) return names;
  for (const parameter of parameters) {
    if (!isNode(parameter) || parameter.type !== "Identifier") continue;
    const name = parameter["name"];
    if (typeof name === "string") names.add(name);
  }
  return names;
}

/**
 * The `import()` nodes the declared loader sites cover.
 *
 * Three conditions must all hold, and each one is a way a caller could otherwise
 * launder a specifier: the file must be the declared file, the import must be
 * inside the declared function, and the whole specifier must be the declared
 * parameter's bare identifier (`import(path)`), never a property, a call result or a
 * template literal built from it.
 */
export function declaredLoaderImports(
  program: AstNode,
  file: string,
  sites: readonly ScenarioLoaderSite[] = SCENARIO_LOADER_SITES,
): ReadonlySet<AstNode> {
  const allowed = new Set<AstNode>();
  for (const site of sites) {
    if (site.file !== file) continue;
    const declaration = functionDeclaration(program, site.declaration);
    if (declaration === null) continue;
    if (!parameterNames(declaration).has(site.parameter)) continue;
    walk(declaration, (node) => {
      if (node.type !== "ImportExpression") return;
      const source = node["source"];
      if (isNode(source) && source.type === "Identifier" && source["name"] === site.parameter) allowed.add(node);
    });
  }
  return allowed;
}

/** Resolves one specifier and reports it when forbidden or unauditable. */
function reportSpecifier(context: ScanContext, prefix: string, value: unknown, node: AstNode): void {
  const specifier = staticString(value, context.bindings);
  if (specifier === null) {
    context.report(node, `${prefix}/unresolved`, "module specifier is only known at runtime, so the guard cannot audit it");
    return;
  }
  const forbidden = forbiddenSpecifier(specifier);
  if (forbidden !== null) context.report(node, `${prefix}/${forbidden.rule}`, `forbidden module specifier "${specifier}"`);
}

function inspectModuleDeclaration(node: AstNode, context: ScanContext): void {
  if (node.type === "ImportDeclaration") {
    const specifiers = node["specifiers"];
    const hasSpecifiers = Array.isArray(specifiers) && specifiers.length > 0;
    reportSpecifier(context, hasSpecifiers ? "static-module-specifier" : "side-effect-module-specifier", node["source"], node);
    return;
  }
  if (node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") {
    if (node["source"] !== null && node["source"] !== undefined) reportSpecifier(context, "export-module-specifier", node["source"], node);
    return;
  }
  if (node.type === "ImportExpression") {
    // The declared loader site is the only place an unresolved specifier is
    // allowed. A *static* one is still resolved and checked, there too: the
    // exemption covers the runtime path the CLI was given, nothing else.
    if (staticString(node["source"], context.bindings) === null && context.loaderImports.has(node)) return;
    reportSpecifier(context, "dynamic-module-specifier", node["source"], node);
  }
}

/** Call/new whose callee is a bare name: `require(...)`, `fetch(...)`, `new WebSocket(...)`. */
function inspectNamedCall(node: AstNode, name: string, firstArgument: unknown, context: ScanContext): void {
  if (name === "eval" || name === "Function") {
    // Runtime-compiled code is unauditable, so it is refused rather than trusted.
    context.report(node, "dynamic-code/eval", `dynamic code evaluation through ${name} in authored code`);
    return;
  }
  if (node.type === "CallExpression" && name === "require") {
    reportSpecifier(context, "require-module-specifier", firstArgument, node);
    return;
  }
  if (node.type === "CallExpression" && name === "fetch") {
    context.report(node, "network-call/fetch", "direct fetch call in authored code");
    return;
  }
  if (NETWORK_GLOBALS.has(name)) context.report(node, `network-global/${name}`, `network primitive ${name} used in authored code`);
}

function inspectCall(node: AstNode, context: ScanContext): void {
  if (node.type !== "CallExpression" && node.type !== "NewExpression") return;
  const callee = node["callee"];
  if (!isNode(callee)) return;
  const args = node["arguments"];
  const firstArgument = Array.isArray(args) ? args[0] : undefined;
  if (callee.type === "Identifier") {
    const name = callee["name"];
    if (typeof name === "string") inspectNamedCall(node, name, firstArgument, context);
    return;
  }
  if (node.type !== "CallExpression" || callee.type !== "MemberExpression") return;
  const holder = callee["object"];
  if (!isNode(holder) || holder.type !== "Identifier" || holder["name"] !== "process") return;
  if (memberName(callee, context.bindings) === "getBuiltinModule") reportSpecifier(context, "builtin-module-specifier", firstArgument, node);
}

/** `globalThis["fetch"]` and friends: a network primitive reached without an import. */
function inspectMemberReference(node: AstNode, context: ScanContext): void {
  if (node.type !== "MemberExpression") return;
  const holder = node["object"];
  if (!isNode(holder) || holder.type !== "Identifier") return;
  const objectName = holder["name"];
  if (typeof objectName !== "string" || !GLOBAL_OBJECTS.has(objectName)) return;
  const name = memberName(node, context.bindings);
  if (name === null || !NETWORK_GLOBALS.has(name)) return;
  context.report(node, `network-global/${name}`, `network primitive ${objectName}.${name} referenced in authored code`);
}

export interface SourceScanOptions {
  /** Declared runtime-import sites; defaults to `SCENARIO_LOADER_SITES`. */
  readonly loaderSites?: readonly ScenarioLoaderSite[];
}

export function scanSource(source: string, file: string, options: SourceScanOptions = {}): DispatchFinding[] {
  const program = parseModule(source, file);
  if ("error" in program) {
    return [{ file, line: 1, rule: "unparseable-source", detail: `file cannot be parsed, so it cannot be audited: ${program.error}` }];
  }
  const findings: DispatchFinding[] = [];
  const context: ScanContext = {
    bindings: topLevelConstants(program),
    loaderImports: declaredLoaderImports(program, file, options.loaderSites ?? SCENARIO_LOADER_SITES),
    report: (node, rule, detail) => {
      findings.push({ file, line: node.loc?.start.line ?? 1, rule, detail });
    },
  };
  walk(program, (node) => {
    inspectModuleDeclaration(node, context);
    inspectCall(node, context);
    inspectMemberReference(node, context);
  });
  return findings.sort((left, right) => left.line - right.line || left.rule.localeCompare(right.rule));
}

/** Concrete files Node would load from authored `src`, minus the verbatim upstream tree. */
function authoredFiles(root: string): string[] {
  const srcDir = join(root, "src");
  const found: string[] = [];
  const walkDir = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        const relativeDir = relative(srcDir, absolute).split("\\").join("/");
        // Authored tooling under src/vendor (e.g. manifest.ts) stays in the domain;
        // only the verbatim upstream tree is exempt.
        if (relativeDir === EXCLUDED_TREE) continue;
        walkDir(absolute);
      } else if (entry.isFile() && SCANNED_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        found.push(relative(root, absolute).split("\\").join("/"));
      }
    }
  };
  walkDir(srcDir);
  return found.sort();
}

/** An authored slice of a file registered in the vendor manifest. */
export interface AuthoredRegion {
  /** Repository-relative POSIX path. */
  readonly path: string;
  /**
   * `header`: the declared import header at the top of a vendored file.
   * `file`: a manifest entry with `role: "authored"`, which has no upstream body.
   */
  readonly kind: "header" | "file";
  /** Authored lines counted from the top of the file (the whole file for `file`). */
  readonly lines: number;
}

export interface AuthoredScan {
  /** Every authored file that was actually scanned (proves the guard is not vacuous). */
  readonly files: readonly string[];
  /** Every authored region inside the vendored tree that was scanned. */
  readonly regions: readonly AuthoredRegion[];
  readonly findings: readonly DispatchFinding[];
}

/**
 * The authored regions the manifest declares inside the vendored tree.
 *
 * A missing manifest entry is not a smaller domain: an entry whose file is gone,
 * or whose rule cannot be parsed, is reported as a finding so that deleting the
 * declaration cannot narrow the guard silently.
 */
function authoredRegions(root: string): { readonly regions: readonly AuthoredRegion[]; readonly findings: readonly DispatchFinding[] } {
  const regions: AuthoredRegion[] = [];
  const findings: DispatchFinding[] = [];
  for (const entry of loadVendorManifest(root)) {
    let bytes: string;
    try {
      bytes = readFileSync(join(root, entry.vendoredPath), "utf8");
    } catch {
      findings.push({
        file: entry.vendoredPath,
        line: 1,
        rule: "authored-region/missing-file",
        detail: "the manifest names this file but it cannot be read, so its authored bytes cannot be audited",
      });
      continue;
    }
    if (entry.role === "authored") {
      regions.push({ path: entry.vendoredPath, kind: "file", lines: bytes.split("\n").length });
      findings.push(...scanSource(bytes, entry.vendoredPath));
      continue;
    }
    let rule;
    try {
      rule = parseTransformedRegion(entry.transformedRegion);
    } catch (error) {
      findings.push({
        file: entry.vendoredPath,
        line: 1,
        rule: "authored-region/unparseable-rule",
        detail: `transformedRegion cannot be parsed, so the authored lines cannot be located: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    if (rule.kind !== "extract" || rule.headerLines === 0) continue;
    const header = declaredHeader(rule, bytes);
    if (header.length === 0) continue;
    regions.push({ path: entry.vendoredPath, kind: "header", lines: header.length });
    // The header is the top of the file, so a finding's line number is the file's.
    findings.push(...scanSource(header.join("\n"), entry.vendoredPath));
  }
  return { regions, findings };
}

/**
 * Scans the whole authored surface: every Node-loadable file under `src/` except
 * the vendored tree, plus every authored region the manifest declares inside that
 * tree.
 */
export function scanAuthoredSources(root: string): AuthoredScan {
  const files = authoredFiles(root);
  const findings = files.flatMap((file) => scanSource(readFileSync(join(root, file), "utf8"), file));
  const vendored = authoredRegions(root);
  return { files, regions: vendored.regions, findings: [...findings, ...vendored.findings] };
}
