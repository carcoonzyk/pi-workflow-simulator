import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isNode, parseModule, staticString, topLevelConstants, walk } from "./ast.ts";
import { SCENARIO_LOADER_SITES, declaredLoaderImports } from "./dispatch-scanner.ts";

/**
 * Guardrail for the one relaxed TypeScript strictness flag (pi-workflow-simulator#13,
 * review W-6) and for the scope the strict project claims (review W-1).
 *
 * The verbatim vendored kernel passes `undefined` to optional fields, so the
 * baseline project must relax `exactOptionalPropertyTypes`; the strict project
 * turns it back on for every authored module that no vendored byte reaches. Four
 * things can quietly go wrong:
 *
 * 1. a second strictness flag gets relaxed because "the vendored file needed it";
 * 2. the strict project stops being part of the gate, so its assertions only run
 *    when somebody remembers them;
 * 3. the strict include list shrinks (or absorbs a kernel-bound module, which
 *    would fail the gate for a reason nobody declared);
 * 4. the *prose* says "the entire kernel-free surface" while a kernel-free module
 *    sits outside the program, so the claim silently becomes bigger than the
 *    measurement (review W-1: `src/agents/frontmatter.ts` was exactly that).
 *
 * (4) is why the split below is not a hand-written list: it is derived from each
 * module's real import graph, in both directions, so the sentence in
 * `docs/vendor-manifest.md` is either true or this gate is red.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const VENDOR_TREE = "src/vendor/pi-subagents";

interface TsConfig {
  readonly compilerOptions?: Record<string, unknown>;
  readonly include?: readonly string[];
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(join(ROOT, relativePath), "utf8")) as T;
}

/** Repo-relative POSIX path, so the guard behaves the same on every platform. */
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

/**
 * `import type` / `export type { ... } from` are erased by Node's type stripper,
 * but the census counts them: a type-only edge still pulls the vendored file into
 * the TypeScript program, which is the whole reason the strict project cannot
 * cover that module. Rewriting the modifier turns the edge into an ordinary
 * import for the AST scan; text inside a comment or a string stays text, so this
 * cannot invent an edge (proven by the scanner controls below).
 */
const TYPE_ONLY_MODIFIER = /(^|\n)(\s*import\s+)type(?=\s)|(^|\n)(\s*export\s+)type(?=\s*[{*])/gu;

function moduleSpecifiers(source: string, file: string): string[] {
  const normalised = source.replace(TYPE_ONLY_MODIFIER, (...groups: string[]) =>
    groups[1] === undefined ? `${groups[3]}${groups[4]}` : `${groups[1]}${groups[2]}`,
  );
  const parsed = parseModule(normalised, file);
  if (!isNode(parsed)) throw new Error(`the census cannot parse ${file}: ${parsed.error}`);
  const bindings = topLevelConstants(parsed);
  // Lane B2 (pi-workflow-simulator#20): the one declared scenario loader imports a
  // path that is only known at runtime. That specifier is not an import *edge* -
  // there is nothing to resolve - so the census skips exactly the node the
  // no-real-dispatch guard already pins by file, function and parameter, and keeps
  // failing closed on every other unresolved specifier.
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
    // The declared loader site is skipped because there is no edge to follow, not
    // because its target is trusted; every other unreadable specifier still throws.
    if (specifier === null && node.type === "ImportExpression" && loaderImports.has(node)) return;
    // Fail closed: a specifier nobody can read is an audit hole, not a pass.
    if (specifier === null) throw new Error(`${file} imports a module specifier that is not a static string`);
    found.push(specifier);
  });
  return found;
}

function isVendored(path: string): boolean {
  return path === VENDOR_TREE || path.startsWith(`${VENDOR_TREE}/`);
}

/** Does this module's import graph reach a vendored byte? Cycles contribute no new evidence. */
function reachesVendoredBytes(module: string, visiting: Set<string> = new Set()): boolean {
  if (visiting.has(module)) return false;
  visiting.add(module);
  try {
    for (const specifier of moduleSpecifiers(readFileSync(join(ROOT, module), "utf8"), module)) {
      if (!specifier.startsWith(".")) continue;
      const target = repoPath(resolve(dirname(join(ROOT, module)), specifier));
      if (isVendored(target)) return true;
      if (!existsSync(join(ROOT, target))) throw new Error(`${module} imports '${specifier}', which does not resolve to a file`);
      if (reachesVendoredBytes(target, visiting)) return true;
    }
    return false;
  } finally {
    visiting.delete(module);
  }
}

/** The authored `src` files the strict project actually compiles. */
function strictSources(include: readonly string[]): string[] {
  const files = new Set<string>();
  for (const entry of include) {
    if (!entry.startsWith("src/")) continue;
    if (entry.endsWith("/**/*.ts")) {
      const prefix = entry.slice(0, -"/**/*.ts".length);
      for (const file of authoredSources()) if (file.startsWith(`${prefix}/`)) files.add(file);
    } else {
      files.add(entry);
    }
  }
  return [...files].sort();
}

/**
 * The authored modules the strict project cannot cover, each because its import
 * graph (value *or* type-only) reaches a vendored byte. Pinned rather than
 * inferred: a module that gains or loses such an edge is a claim change, and the
 * `docs/vendor-manifest.md` residue paragraph has to move with it.
 */
const KERNEL_BOUND_AUTHORED = [
  "src/agents/catalog.ts",
  "src/agents/directories.ts",
  "src/agents/index.ts",
  "src/agents/name-error.ts",
  "src/kernel/index.ts",
  "src/kernel/launch-bridge.ts",
  "src/kernel/simulation-kernel.ts",
  "src/preflight/build-preflight.ts",
  "src/preflight/index.ts",
  "src/preflight/static-validation.ts",
  // Lane B0 (pi-workflow-simulator#21): the runner, its projection and the barrel
  // bind the kernel; the table, control scheduler, checks and verdict halves are
  // kernel-free and stay in the strict program above.
  "src/scenario/index.ts",
  "src/scenario/projection.ts",
  // Lane A3 (pi-workflow-simulator#52): the run entry calls the existing runner,
  // so it binds the kernel and cannot be strictly compiled; the compile half above
  // (src/scenario/compile/**) stays kernel-free and is listed in the strict include.
  "src/scenario/run-json-case.ts",
  "src/scenario/runner.ts",
  // Lane B2 (pi-workflow-simulator#20): the delivery surfaces reach the kernel
  // through the runner, so neither can be strictly compiled; the report builders,
  // the argument parser, the loader and the structural host types are kernel-free
  // and are listed in the strict include above.
  "src/cli/index.ts",
  // Lane A4 (#53): the single JSON simulation entry calls the A3 runner, so it binds
  // the kernel and cannot be strictly compiled; the dispatch and validate halves are
  // kernel-free and listed in the strict include above.
  "src/cli/json-simulation.ts",
  "src/extension/index.ts",
  "src/extension/tool.ts",
  "src/index.ts",
];

test("the strict project re-enables exactly the one flag the vendored kernel forces off", () => {
  const base = readJson<TsConfig>("tsconfig.json");
  const strict = readJson<TsConfig>("tsconfig.strict.json");
  const baseOptions = base.compilerOptions ?? {};
  const strictOptions = strict.compilerOptions ?? {};

  assert.equal(baseOptions.exactOptionalPropertyTypes, false, "the baseline relaxes the vendored flag");
  assert.equal(strictOptions.exactOptionalPropertyTypes, true, "the strict project turns it back on");
  assert.equal(baseOptions.strict, true);

  // tsconfig.strict.json extends the baseline, so its effective options are the
  // baseline plus its own overrides; any difference other than the vendored flag
  // is a strictness change nobody asked for.
  const effectiveStrict = { ...baseOptions, ...strictOptions };
  const differing = Object.keys(effectiveStrict).filter((key) => effectiveStrict[key] !== baseOptions[key]);
  assert.deepEqual(differing, ["exactOptionalPropertyTypes"], "a second relaxed strictness flag is how this setting rots");
});

/**
 * The authored preflight modules that bind the vendored validator
 * (pi-workflow-simulator#14).
 *
 * `validateWorkflowScript` lives inside the verbatim kernel file, so any module
 * that calls it pulls the whole kernel into its TypeScript program - and the
 * kernel cannot compile with `exactOptionalPropertyTypes` on (three upstream call
 * sites, see the baseline relaxation above). The preflight therefore splits: the
 * kernel-free half stays strictly compiled, and this list names the bound half so
 * nobody has to infer it from a compiler error. `preflight/index.ts` is the barrel
 * that re-exports `buildPreflight`, so it is bound as well.
 */
const KERNEL_BOUND_PREFLIGHT = [
  "src/preflight/build-preflight.ts",
  "src/preflight/index.ts",
  "src/preflight/static-validation.ts",
];

test("the strict project covers the whole kernel-free authored surface", () => {
  const strict = readJson<TsConfig>("tsconfig.strict.json");
  // Pinned exactly: an addition is a claim change (and must be measured), a
  // removal is the surface quietly losing its strict dimension. The preflight is
  // listed file by file because it is the one authored directory that splits
  // across the kernel boundary; a glob would silently pull the kernel in.
  assert.deepEqual(strict.include, [
    "src/agents/digest.ts",
    "src/agents/frontmatter.ts",
    "src/agents/ordering.ts",
    "src/agents/spawn-budget.ts",
    // Lane A4 (pi-workflow-simulator#53): the catalog index, its resolution and its
    // cross-check read contracts and the A1 loader only - no vendored byte.
    "src/catalog/**/*.ts",
    // Lane B5 (pi-workflow-simulator#22): the shared predicates are kernel-free
    // (they only read CallProjection), so they join the strictly compiled surface.
    "src/checks/predicates.ts",
    "src/cli/args.ts",
    // Lane A4 (#53): the selector resolver and the extension dispatcher read the
    // catalog index and contracts only.
    "src/cli/json-request.ts",
    // Lane C2 (pi-workflow-simulator#25): the offline `sanitize` export imports no
    // vendored byte (contracts + node:fs/path/crypto only), so it is kernel-free.
    "src/cli/sanitize.ts",
    // Lane C3 (pi-workflow-simulator#27): the barrel is only a re-export list now,
    // and the four modules behind it import the same kernel-free set, so the whole
    // sanitize directory is strict-compiled instead of a single pinned file.
    "src/cli/sanitize/**/*.ts",
    // Lane A4 (#53): the extension dispatch and the validate command are kernel-free;
    // json-simulation.ts is the one module that binds the kernel and is named below.
    "src/cli/source-kind.ts",
    "src/cli/validate.ts",
    "src/contracts/**/*.ts",
    // Lane B3 (pi-workflow-simulator#62): the read-only duplicate analysis reads the
    // A1 loader and the A3 compile layer only - no vendored byte - so it is
    // strictly compiled instead of drifting out of the program.
    "src/dedupe/**/*.ts",
    // Lane B1 (pi-workflow-simulator#60): the author-side draft writer reads the
    // filesystem and nothing else - no vendored byte, no simulator module - so it is
    // strictly compiled instead of drifting out of the program.
    "src/drafts/**/*.ts",
    // pi-workflow-simulator#108: the drawer seam is kernel-free (node:url only), so it
    // joins the strictly compiled surface instead of drifting out of it.
    "src/extension/app-drawer.ts",
    // pi-workflow-simulator#116: the details projection is a pure function over the
    // outcome types and the field tables (no kernel, no filesystem), so it joins the
    // strictly compiled surface instead of drifting out of it.
    "src/extension/details.ts",
    "src/extension/request.ts",
    "src/extension/schemas.ts",
    // pi-workflow-simulator#117: the two tool names are a zero-import constant module -
    // that is exactly what lets app-drawer.ts key its leaf face on them - so it joins
    // the strictly compiled surface instead of drifting out of it.
    "src/extension/tool-names.ts",
    "src/extension/types.ts",
    "src/extension/validate-tool.ts",
    "src/kernel/capabilities.ts",
    "src/kernel/trace.ts",
    // Lane B2 (pi-workflow-simulator#61): the promotion gate reads the catalog, the
    // JSON loaders and node:fs only; the simulator is reached through an injected
    // runner, so the whole lane stays kernel-free and is strictly compiled.
    "src/lifecycle/**/*.ts",
    // Lane A2 (pi-workflow-simulator#50): the versioned predicate registry reads
    // only contracts + the shared CallProjection helpers, so it stays kernel-free
    // and joins the strictly compiled surface instead of drifting out of it.
    "src/predicates/**/*.ts",
    "src/preflight/compatibility.ts",
    "src/preflight/target.ts",
    // pi-workflow-simulator#95 wave 9: the retired ReportV1 builders (build.ts,
    // summary.ts, write.ts) left the program with the code they contained; the layout,
    // the outcome vocabulary and trace-file.ts (read by the V2 writer) stay.
    "src/report/index.ts",
    "src/report/layout.ts",
    "src/report/outcome.ts",
    "src/report/trace-file.ts",
    // Lane A4 (#53): ReportV2 keeps the same kernel-free split the V1 builders had.
    "src/report/v2/**/*.ts",
    "src/scenario/checks.ts",
    // Lane A3 (pi-workflow-simulator#52): the compile layer reads contracts, the
    // A1 JSON loader and the A2 predicate registry only - no vendored byte - so the
    // whole directory is strict-compiled instead of a single pinned file.
    "src/scenario/compile/**/*.ts",
    "src/scenario/control.ts",
    "src/scenario/data.ts",
    "src/scenario/errors.ts",
    // Lane A1 (pi-workflow-simulator#51): the strict JSON loader imports contracts
    // plus ajv/jsonc-parser only - no vendored byte - so the whole directory is
    // strict-compiled instead of a single pinned file.
    "src/scenario/json/**/*.ts",
    "src/scenario/launch-engine.ts",
    "src/scenario/table.ts",
    "src/scenario/types.ts",
    "src/scenario/verdict.ts",
    "src/vendor/manifest.ts",
    "test/contracts/**/*.ts",
    "test/guards/**/*.ts",
    "test/vendor/projection.ts",
    "test/vendor/provenance.ts",
    "test/vendor/upstream.ts",
  ]);

  // The census that makes the sentence true in both directions. Coverage: no
  // authored module without a vendored import may sit outside the strict program.
  // Soundness: no module inside it may reach a vendored byte. Residue: the bound
  // set is exactly the pinned list, so neither a new kernel-free module nor a
  // quietly vanished edge can leave the docs describing a different tree.
  const authored = authoredSources();
  const bound = authored.filter((module) => reachesVendoredBytes(module));
  const included = strictSources(strict.include ?? []);
  assert.deepEqual(bound, [...KERNEL_BOUND_AUTHORED].sort(), "the residue is declared, not inferred");
  assert.deepEqual(
    authored.filter((module) => !bound.includes(module) && !included.includes(module)),
    [],
    "a kernel-free authored module outside tsconfig.strict.json is the 'entire surface' claim becoming false",
  );
  assert.deepEqual(
    included.filter((module) => bound.includes(module)),
    [],
    "a module whose import graph reaches a vendored byte cannot be strictly compiled",
  );
});

test("the census scanner counts type-only edges and ignores prose", () => {
  // Controls that keep the census from becoming a substring search: the exact miss
  // that let `src/agents/frontmatter.ts` sit outside the program in review W-1,
  // and the false positive a regex-based version would have accepted.
  const typeOnly = 'import type { Kernel } from "../../src/vendor/pi-subagents/index.ts";\nexport const x = 1;\n';
  assert.deepEqual(
    moduleSpecifiers(typeOnly, "probe.ts"),
    ["../../src/vendor/pi-subagents/index.ts"],
    "a type-only import is still an edge: it pulls the vendored file into the program",
  );
  const proseOnly = '// import type { Kernel } from "../../src/vendor/pi-subagents/index.ts";\nconst note = "import { x } from \\"./vendor.ts\\"";\nexport const x = 1;\n';
  assert.deepEqual(moduleSpecifiers(proseOnly, "probe.ts"), [], "a comment or string that mentions an import is not an edge");
  // Lane B2's declared loader exemption retired with the loader itself
  // (pi-workflow-simulator#68): there is no file whose runtime specifier is skipped
  // any more, so the *same* shape is now an audit hole wherever it appears. These
  // two controls prove the exemption is really gone instead of silently widened.
  const loaderShape = 'export async function loadScenarioModule(path: string) {\n  return await import(path);\n}\n';
  for (const file of ["src/cli/load-scenario.ts", "src/cli/other.ts"]) {
    assert.throws(() => moduleSpecifiers(loaderShape, file), /not a static string/u, file + ": no site is exempt any more");
  }
  assert.throws(
    () =>
      moduleSpecifiers(
        'export async function loadScenarioModule(path: string) {\n  return await import(`' + "$" + '{path}`);\n}\n',
        "src/cli/load-scenario.ts",
      ),
    /not a static string/u,
    "a computed specifier is refused everywhere",
  );
});

test("every preflight module is either strictly compiled or named as kernel-bound", () => {
  // The census that keeps the split honest in both directions: a new preflight
  // module is either in the strict include list or in the kernel-bound list, and
  // neither list may name a file that no longer exists. Without this, "the
  // preflight is strict" and "the preflight silently left the strict program" look
  // identical from the outside.
  const strict = readJson<TsConfig>("tsconfig.strict.json");
  const included = (strict.include ?? []).filter((pattern) => pattern.startsWith("src/preflight/"));
  const present = readdirSync(join(ROOT, "src/preflight"))
    .filter((name) => name.endsWith(".ts"))
    .map((name) => `src/preflight/${name}`)
    .sort();
  assert.deepEqual(present, [...included, ...KERNEL_BOUND_PREFLIGHT].sort(), "the strict/bound split must cover src/preflight exactly");
  for (const path of [...included, ...KERNEL_BOUND_PREFLIGHT]) {
    assert.ok(present.includes(path), `${path} is pinned but does not exist`);
  }
  // The exclusion list is not a parking space: each bound module must really bind
  // the vendored validator, otherwise it belongs in the strict program.
  for (const path of KERNEL_BOUND_PREFLIGHT) {
    assert.match(
      readFileSync(join(ROOT, path), "utf8"),
      /from "\.\/(?:static-validation|build-preflight)\.ts"|vendor\/pi-subagents/u,
      `${path} no longer binds the vendored validator; it can be strictly compiled again`,
    );
  }
});

test("the strict project is wired into the typecheck gate", () => {
  const pkg = readJson<{ scripts?: Record<string, string> }>("package.json");
  const typecheck = pkg.scripts?.typecheck ?? "";
  assert.match(typecheck, /tsconfig\.strict\.json/u, "a strict project nobody runs proves nothing");
});

test("the relaxation is documented as a vendored constraint, not a preference", () => {
  const doc = readFileSync(join(ROOT, "docs/vendor-manifest.md"), "utf8");
  assert.match(doc, /exactOptionalPropertyTypes/u);
  assert.match(doc, /tsconfig\.strict\.json/u, "the doc must name where the strictness is restored");
  // Review W-1: the scope is the authored `src` surface computed from the import
  // graph, and the doc has to say so instead of promising a bigger one.
  assert.match(
    doc,
    /every authored `src` module whose import graph is free of\s+vendored bytes/u,
    "the doc must state the scope this census enforces",
  );
});
