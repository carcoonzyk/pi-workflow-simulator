import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCliArgs } from "../../src/cli/args.ts";
import { SCENARIO_LOADER_SITES, scanAuthoredSources } from "./dispatch-scanner.ts";

/**
 * The retired scenario-module execution path (pi-workflow-simulator#68 items 1 + 5;
 * #44 Resolution sections 1-2).
 *
 * This is the structural half of the #36 closure. #36's mechanism was a **cached ESM
 * module graph**: editing a scenario module and re-running reused the first
 * evaluation, so a verdict could describe bytes that no longer existed. The fix is
 * not a cache-buster (that only covers the entry, and only for some loaders) - it is
 * removing the mechanism, and this file is where "removed" is measured instead of
 * asserted:
 *
 * - the three modules that made up the path are gone, not merely unused;
 * - the authored surface contains **no** dynamic import and no `createRequire`, so
 *   there is no seam left through which a module could be loaded from data;
 * - `scenarios/` no longer contains a single retired TypeScript leg, and since
 *   pi-workflow-simulator#66 it contains no `.ts` at all: the self-test fixtures moved
 *   into `test/scenarios/`, so the corpus directory is only the corpus.
 *
 * Two of these are deliberately redundant with the AST scanner. The scanner proves
 * the *shape* rule; the text census is the one a shell can reproduce with the
 * \`grep\` command the ticket names, and a future loader shape the scanner has not
 * learned yet would still have to be written down as an import.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Files the retired loader was made of; each one is now a hole if it reappears. */
const RETIRED_MODULES = ["src/cli/load-scenario.ts", "src/preflight/scenario-module.ts", "src/cli/simulation.ts"];

function walk(dir: string): string[] {
  const found: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else found.push(path);
    }
  };
  visit(dir);
  return found;
}

test("the retired loader modules do not exist any more", () => {
  for (const file of RETIRED_MODULES) {
    assert.equal(existsSync(join(ROOT, file)), false, file + " is the mechanism #36 names; it must be deleted, not kept unused");
  }
});

test("the authored surface has no dynamic import and no require, so no data can name a module", () => {
  // The scanner's own domain: every Node-loadable authored file under src/, plus the
  // authored regions inside the vendored tree.
  const scan = scanAuthoredSources(ROOT);
  assert.deepEqual(scan.findings, [], "the scanned surface must be clean");
  assert.deepEqual(SCENARIO_LOADER_SITES, [], "the scenario-loader exemption is gone: there is no legitimate runtime specifier left");
  // A text census for the two constructors the AST scanner cannot see through a
  // comment: `createRequire` and a bare `require(` call. The dynamic-import half is
  // the scanner's job - it distinguishes a comment or a type position from a call,
  // which a substring search cannot - and `scan.findings` above is that assertion.
  const suspicious = scan.files.filter((file) => {
    const source = readFileSync(join(ROOT, file), "utf8");
    return source.includes("createRequire") || /(^|[^.\w])require\(/u.test(source);
  });
  assert.deepEqual(suspicious, [], "no authored module may build a specifier at runtime: " + suspicious.join(", "));
});

test("no retired TypeScript scenario survives under scenarios/, which holds the corpus and nothing else", () => {
  const scenarios = readdirSync(join(ROOT, "scenarios"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
  // A closed census rather than a deny-list: a new directory has to be added here,
  // which is the review this line exists to force. Since #66 the set is exactly the
  // lifecycle directories - the fixture tree that used to be the `.ts` exception is
  // under `test/scenarios/`, where the suites that import it live.
  assert.deepEqual(
    scenarios,
    ["catalog"],
    "the public tree ships only the published catalog under scenarios/",
  );
  for (const retired of ["r9", "r10-aether536", "r11-aether549", "r12-aether548", "r13-aether553", "r14-wayfinder-loop", "r15-delivery", "shared"]) {
    assert.equal(scenarios.includes(retired), false, retired + " is a retired TypeScript leg directory");
  }
  const typescript = walk(join(ROOT, "scenarios"))
    .filter((path) => path.endsWith(".ts"))
    .map((path) => path.slice(ROOT.length + 1).split("\\").join("/"));
  assert.deepEqual(typescript, [], "no TypeScript scenario definition lives under scenarios/ any more");
  // The move is a move, not a deletion: the fixture tree the suites import is present
  // under `test/` and is what the e2e census walks.
  assert.equal(existsSync(join(ROOT, "test", "scenarios", "define.ts")), true, "the e2e fixtures moved to test/scenarios, they were not deleted");
});

test("the JSON pipeline is the only producer of a ScenarioDefinition left in the product", () => {
  // The legacy path's shape checker is gone with it. What replaces it is not a
  // promise: the only runtime producer is the JSON compiler, and the only other
  // producers are tests handing a typed value to the runner.
  const producers = walk(join(ROOT, "src"))
    .map((path) => path.slice(ROOT.length + 1).split("\\").join("/"))
    .filter((file) => readFileSync(join(ROOT, file), "utf8").includes("ScenarioDefinition"));
  assert.deepEqual(
    producers.sort(),
    [
      "src/contracts/scenario.ts",
      "src/preflight/build-preflight.ts",
      "src/scenario/compile/case.ts",
      "src/scenario/compile/index.ts",
      "src/scenario/compile/types.ts",
      "src/scenario/runner.ts",
    ],
    "the type is produced by the JSON compiler and consumed by the runner; a second producer would be a second source of truth",
  );
  assert.equal(readFileSync(join(ROOT, "src/scenario/compile/case.ts"), "utf8").includes("export function compileCaseDocument"), true);
});
test("there is no legacy switch: a rollback is a git history operation, not a flag", () => {
  // pi-workflow-simulator#66 §A3: the cutover has no production escape hatch. A flag
  // named `--legacy` / `--allow-ts` / `--v1` would be that escape hatch - one flag and
  // the deleted loader is reachable again - so the grammar has to refuse every one of
  // them by name, and the source has to have no "fallback" word in its dispatch.
  const escapeFlags = ["--legacy", "--allow-legacy", "--allow-ts", "--ts", "--v1", "--fallback", "--no-strict"];
  for (const flag of escapeFlags) {
    for (const command of ["run", "validate"]) {
      const parsed = parseCliArgs([command, "--catalog-id", "a/b", flag]);
      assert.equal(parsed.kind, "usage-error", command + " " + flag + " must be a usage error, got " + JSON.stringify(parsed));
      assert.match(String(parsed.kind === "usage-error" ? parsed.message : ""), /unknown option|needs a value/u, command + " " + flag);
    }
  }
  // The two dispatch modules are the ones a fallback branch would be written into.
  // Comments and string literals are stripped first: the usage text legitimately says
  // "no module fallback", and a comment may explain the retired branch - what must not
  // exist is the word in an identifier, a key or a condition.
  for (const file of ["src/cli/source-kind.ts", "src/cli/args.ts"]) {
    const source = readFileSync(join(ROOT, file), "utf8");
    const codeOnly = source
      .replace(/\/\*[\s\S]*?\*\//gu, "")
      .replace(/^\s*\/\/.*$/gmu, "")
      .replace(/"(?:[^"\\]|\\.)*"/gu, '""')
      .replace(/`(?:[^`\\]|\\.)*`/gu, "``");
    assert.equal(/fallback|fall-back/iu.test(codeOnly), false, file + " must not implement a fallback path");
    assert.equal(/legacy/iu.test(codeOnly), false, file + ": a legacy switch must not sit in the dispatch code");
  }
});
