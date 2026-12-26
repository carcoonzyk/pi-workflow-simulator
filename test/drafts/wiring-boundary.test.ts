import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isNode, parseModule, staticString, topLevelConstants, walk } from "../guards/ast.ts";
import { SCENARIO_LOADER_SITES, declaredLoaderImports } from "../guards/dispatch-scanner.ts";

/**
 * Wiring boundary for the draft writer (ticket #60 ruling 2 + WCN).
 *
 * The writer is an **author-side** helper: nothing in the simulator may call it,
 * and it may not reach into the simulator's runtime. Both halves are censuses
 * over the real import graph rather than a grep for a spelling, and the domain is
 * proven non-vacuous by the positive controls at the end of each leg.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const VENDOR_TREE = "src/vendor/pi-subagents";
const DRAFTS_TREE = "src/drafts";

function repoPath(absolute: string): string {
  return relative(ROOT, absolute).split(sep).join("/");
}

/** Every authored `.ts` under `src`, with the verbatim vendored tree excluded. */
function authoredSources(): string[] {
  const found: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (repoPath(absolute) !== VENDOR_TREE) visit(absolute);
      } else if (entry.isFile() && absolute.endsWith(".ts")) {
        found.push(repoPath(absolute));
      }
    }
  };
  visit(join(ROOT, "src"));
  return found.sort();
}

/** Static module specifiers of one file, read from the AST (comments and strings stay text). */
function specifiersOf(file: string): string[] {
  const parsed = parseModule(readFileSync(join(ROOT, file), "utf8"), file);
  if (!isNode(parsed)) throw new Error(`the census cannot parse ${file}: ${parsed.error}`);
  const bindings = topLevelConstants(parsed);
  // The one declared scenario loader imports a path that is only known at runtime;
  // the no-real-dispatch guard already pins that shape by file, function and
  // parameter, so the census skips exactly that node and stays closed everywhere else.
  const loaderImports = declaredLoaderImports(parsed, file, SCENARIO_LOADER_SITES);
  const found: string[] = [];
  walk(parsed, (node) => {
    if (
      node.type !== "ImportDeclaration" &&
      node.type !== "ExportNamedDeclaration" &&
      node.type !== "ExportAllDeclaration" &&
      node.type !== "ImportExpression"
    ) {
      return;
    }
    const sourceNode = node["source"];
    if (!isNode(sourceNode)) return;
    const specifier = staticString(sourceNode, bindings);
    if (specifier === null && node.type === "ImportExpression" && loaderImports.has(node)) return;
    if (specifier === null) throw new Error(`${file} imports a module specifier that is not a static string`);
    found.push(specifier);
  });
  return found;
}

function resolveSpecifier(from: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  return repoPath(resolve(dirname(join(ROOT, from)), specifier));
}

test("no simulator module imports the draft writer", () => {
  const files = authoredSources();
  assert.ok(files.length >= 120, `the census must see the whole authored tree, saw ${files.length} files`);
  for (const known of ["src/contracts/verdict.ts", "src/cli/json-simulation.ts", "src/predicates/registry.ts", `${DRAFTS_TREE}/index.ts`]) {
    assert.ok(files.includes(known), `the census domain must contain ${known}`);
  }

  const importers = files
    .filter((file) => !file.startsWith(`${DRAFTS_TREE}/`))
    .filter((file) => specifiersOf(file).some((specifier) => resolveSpecifier(file, specifier)?.startsWith(`${DRAFTS_TREE}/`) ?? false));

  // The claim is "validate / run / simulate_workflow never call this", and the
  // measurement is the whole authored tree: an empty list is the wiring, not an
  // absence of one.
  assert.deepEqual(importers, [], "the draft writer is author-side; the simulator must not import it");
});

test("the writer itself stays kernel-free and cannot reach a runtime capability", () => {
  const drafts = authoredSources().filter((file) => file.startsWith(`${DRAFTS_TREE}/`));
  assert.ok(drafts.length >= 4, `expected the drafts modules, saw ${drafts.length}`);
  for (const file of drafts) {
    for (const specifier of specifiersOf(file)) {
      if (specifier.startsWith("node:")) continue;
      const target = resolveSpecifier(file, specifier);
      assert.ok(target !== null, `${file} imports the bare specifier "${specifier}"; the writer needs no dependency`);
      assert.ok(target.startsWith(`${DRAFTS_TREE}/`), `${file} imports ${target}; the writer owns no other module`);
    }
  }
});

test("the census is not vacuous: it finds the kernel-bound edges the simulator really has", () => {
  // Positive controls taken from the production tree, one per direction the two
  // legs above assert absent. If the scanner stopped resolving specifiers, these
  // would fail instead of the censuses silently passing on an empty set.
  assert.ok(specifiersOf("src/cli/json-simulation.ts").includes("../scenario/run-json-case.ts"));
  assert.ok(specifiersOf("src/extension/tool.ts").includes("../cli/json-simulation.ts"));
  const extensionImporters = authoredSources()
    .filter((file) => file !== "src/extension/index.ts")
    .filter((file) => specifiersOf(file).includes("./extension/index.ts"));
  assert.deepEqual(extensionImporters, ["src/index.ts"], "the scanner resolves the package entry's own edge");
});

test("the public tree ships no draft bodies: drafts and candidates are ignored wholesale", (t) => {
  const runGit = (args: string[]): { readonly status: number | null; readonly out: string } => {
    const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
    if (result.error) throw result.error;
    return { status: result.status, out: (result.stdout ?? "").trim() };
  };

  // The public tree excludes the author-side directories, so the rule is no longer
  // "bodies are tracked": git must ignore a draft or candidate body outright, and no
  // such body may be tracked.
  const lines = readFileSync(join(ROOT, ".gitignore"), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  for (const blanket of ["scenarios/drafts/", "scenarios/candidates/"]) {
    assert.ok(lines.includes(blanket), `${blanket} must be ignored by the public tree`);
  }
  const scenarioEntries = readdirSync(join(ROOT, "scenarios"));
  for (const excluded of ["drafts", "candidates"]) {
    assert.equal(scenarioEntries.includes(excluded), false, `scenarios/${excluded} must not enter the public tree`);
  }

  // Outside a checkout (a tarball export, a copied tree) git cannot answer; the
  // pattern text above is then the whole assertion.
  const inRepository = spawnSync("git", ["rev-parse", "--git-dir"], { cwd: ROOT, encoding: "utf8" }).status === 0;
  if (!inRepository) {
    t.diagnostic("not a git work tree: asserting the public .gitignore patterns textually instead of via git check-ignore");
    return;
  }

  // Behavioral, not textual: git itself answers whether a body would be committed.
  for (const body of [
    "scenarios/drafts/pi-workflow-simulator#60/20260101T000000000Z-0a0a0a0a/lost-verdict.scenario.json",
    "scenarios/drafts/pi-workflow-simulator#60/20260101T000000000Z-0a0a0a0a/revisions/lost-verdict." + "a".repeat(64) + ".scenario.json",
    "scenarios/candidates/workflow-closeout/lost-verdict.scenario.json",
  ]) {
    const ignored = runGit(["check-ignore", "-v", "--", body]);
    assert.equal(ignored.status, 0, `the public tree must ignore ${body}: ${ignored.out}`);
    assert.match(ignored.out, /scenarios\/(drafts|candidates)\//u, "the ignore rule names the directory it excludes");
  }
  const tracked = runGit(["ls-files", "--", "scenarios/drafts", "scenarios/candidates"]);
  assert.equal(tracked.out, "", "the public tree must not track any draft or candidate body");
});
