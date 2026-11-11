/**
 * Purity guard for the predicate sources (#39 Q9; ticket #50 acceptance "no eval,
 * no RegExp, no real IO").
 *
 * The registry is *data a scenario may name*, so its implementation must be a
 * closed, deterministic function of the evidence: no code generation, no
 * environment probing, no filesystem, no network, no child process, no clock and
 * no randomness. This test parses every authored file under `src/predicates` with
 * the project's own acorn dependency and fails on the first construct that could
 * escape that boundary.
 *
 * Dynamic import is a defect in its own right - `import()` resolves at runtime, so
 * the static import graph stops describing what actually executes - and so is a
 * non-literal specifier. The planted control below pins both, plus the two
 * determinism holes (`Date.now`, `Math.random`).
 *
 * The scanner is itself tested against a planted violation, so "no findings" can
 * never mean "the scanner stopped matching".
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { parse } from "acorn";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const PREDICATE_DIR = join(ROOT, "src", "predicates");

/** Only pure computation: hashing and lexical path handling. */
const ALLOWED_NODE_MODULES = ["node:crypto", "node:path"];

const IO_IDENTIFIERS = ["process", "require", "setTimeout", "setInterval", "fetch"];

interface AcornNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

function walk(node: unknown, visit: (node: AcornNode) => void): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  const candidate = node as AcornNode;
  if (typeof candidate.type === "string") visit(candidate);
  for (const key of Object.keys(candidate)) {
    if (key === "type" || key === "start" || key === "end") continue;
    walk(candidate[key], visit);
  }
}

function literalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Every boundary violation in one source text, as `file ref: description`. */
export function violationsIn(source: string, fileName: string): string[] {
  const violations: string[] = [];
  // The scan parses JavaScript, so the types are stripped first: the guard is about
  // runtime constructs only, and a type annotation can never execute.
  const javascript = stripTypeScriptTypes(source, { mode: "strip" });
  const program = parse(javascript, { ecmaVersion: "latest", sourceType: "module" }) as unknown as AcornNode;
  walk(program, (node) => {
    if (node.type === "ImportDeclaration") {
      const from = literalText((node["source"] as AcornNode | undefined)?.["value"]);
      if (from === undefined) return;
      if (from.startsWith("node:") && !ALLOWED_NODE_MODULES.includes(from)) {
        violations.push(`${fileName}: imports ${from}, which is outside the pure allowlist (${ALLOWED_NODE_MODULES.join(", ")})`);
      }
      if (!from.startsWith("node:") && !from.startsWith(".")) {
        violations.push(`${fileName}: imports the package ${from}; predicates must not depend on runtime code`);
      }
      return;
    }
    if (node.type === "ImportExpression") {
      // `import()` resolves at runtime, so the static import graph stops describing
      // what executes; a non-literal specifier is worse still.
      const specifier = literalText((node["source"] as AcornNode | undefined)?.["value"]);
      violations.push(
        specifier === undefined
          ? `${fileName}: uses a dynamic import with a computed specifier; predicates must import statically`
          : `${fileName}: uses a dynamic import (${specifier}); predicates must import statically`,
      );
      return;
    }
    if (node.type === "Literal" && node["regex"] !== undefined) {
      violations.push(`${fileName}: contains a regular-expression literal`);
      return;
    }
    if (node.type === "CallExpression" || node.type === "NewExpression") {
      const callee = node["callee"] as AcornNode | undefined;
      const name = literalText(callee?.["name"]);
      if (name === "eval") violations.push(`${fileName}: calls eval`);
      if (name === "Function") violations.push(`${fileName}: builds code with the Function constructor`);
      if (name === "RegExp") violations.push(`${fileName}: constructs a RegExp`);
      if (node.type === "NewExpression" && name === "Date") violations.push(`${fileName}: reads the clock via new Date()`);
      const member = callee?.type === "MemberExpression" ? callee : undefined;
      const objectName = literalText((member?.["object"] as AcornNode | undefined)?.["name"]);
      const propertyName = literalText((member?.["property"] as AcornNode | undefined)?.["name"]);
      if (objectName === "Date" && propertyName === "now") violations.push(`${fileName}: reads the clock via Date.now()`);
      if (objectName === "Math" && propertyName === "random") violations.push(`${fileName}: uses Math.random(), which is not deterministic`);
      return;
    }
    if (node.type === "Identifier" && literalText(node["name"]) === "RegExp") {
      violations.push(`${fileName}: references RegExp`);
      return;
    }
    if (node.type === "Identifier" && IO_IDENTIFIERS.includes(literalText(node["name"]) ?? "")) {
      violations.push(`${fileName}: references ${literalText(node["name"])}, which reaches outside the evidence`);
    }
  });
  return violations;
}

function predicateSources(): readonly (readonly [string, string])[] {
  const files = readdirSync(PREDICATE_DIR, { recursive: true })
    .map((entry) => String(entry))
    .filter((entry) => entry.endsWith(".ts"))
    .sort();
  return files.map((file) => {
    const absolute = join(PREDICATE_DIR, file);
    return [relative(ROOT, absolute), readFileSync(absolute, "utf8")] as const;
  });
}

test("no predicate source uses eval, RegExp, runtime code or real IO", () => {
  const sources = predicateSources();
  assert.ok(sources.length >= 10, `the scan must cover the authored surface, saw ${sources.length} files`);
  const violations = sources.flatMap(([file, source]) => violationsIn(source, file));
  assert.deepEqual(violations, []);
});

test("the purity scanner bites on planted violations", () => {
  const planted = [
    'import { readFileSync } from "node:fs";',
    'import leftPad from "left-pad";',
    "const pattern = new RegExp('a');",
    "const literal = /abc/u;",
    "eval('1');",
    'const lazy = () => import("./planted-dependency.ts");',
    "const computed = (specifier) => import(specifier);",
    "const stamp = Date.now();",
    "const roll = Math.random();",
  ].join("\n");
  const found = violationsIn(planted, "planted.ts");
  // Every construct is asserted on its own: one handled case must never stand in
  // for an unhandled one.
  const missing = [
    "node:fs",
    "left-pad",
    "RegExp",
    "regular-expression literal",
    "eval",
    "dynamic import",
    "computed specifier",
    "Date.now",
    "Math.random",
  ].filter((expected) => !found.some((violation) => violation.includes(expected)));
  assert.deepEqual(missing, [], `the scanner must flag every planted construct, it missed: ${missing.join(", ")}`);
});
