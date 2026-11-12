import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
 * - `scenarios/` no longer contains a single retired TypeScript leg: the only `.ts`
 *   files left are the self-test fixtures under `scenarios/e2e/`, which the product
 *   never loads (it cannot: there is no loader).
 *
 * Two of these are deliberately redundant with the AST scanner. The scanner proves
 * the *shape* rule; the text census is the one a shell can reproduce with the
 * \`grep\` command the ticket names, and a future loader shape the scanner has not
 * learned yet would still have to be written down as an import.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Files the retired loader was made of; each one is now a hole if it reappears. */
const RETIRED_MODULES = ["src/cli/load-scenario.ts", "src/preflight/scenario-module.ts", "src/cli/simulation.ts"];

/** The only place a `.ts` may still live under `scenarios/`: self-test fixtures. */
const E2E_PREFIX = "scenarios/e2e/";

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

test("no retired TypeScript scenario survives under scenarios/, and the e2e fixtures are the only exception", () => {
  const scenarios = readdirSync(join(ROOT, "scenarios"));
  // A closed census rather than a deny-list: a new directory has to be added here,
  // which is the review this line exists to force.
  assert.deepEqual(
    scenarios.filter((name) => !name.startsWith(".")).sort(),
    ["catalog", "e2e", "tsconfig.json"],
    "scenarios/ holds the published catalog plus the self-test fixtures and nothing else",
  );
  for (const retired of ["r9", "r10-aether536", "r11-aether549", "r12-aether548", "r13-aether553", "r14-wayfinder-loop", "r15-delivery", "shared"]) {
    assert.equal(scenarios.includes(retired), false, retired + " is a retired TypeScript leg directory");
  }
  const typescript = walk(join(ROOT, "scenarios"))
    .filter((path) => path.endsWith(".ts"))
    .map((path) => path.slice(ROOT.length + 1).split("\\").join("/"));
  assert.ok(typescript.length > 0, "the e2e fixtures really are present, so the exception below is not vacuous");
  assert.deepEqual(
    typescript.filter((path) => !path.startsWith(E2E_PREFIX)),
    [],
    "the only TypeScript left under scenarios/ is the self-test fixture tree",
  );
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
