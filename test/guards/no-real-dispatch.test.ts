import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listVendoredFiles, loadVendorManifest } from "../../src/vendor/manifest.ts";
import { vendorRepoRoot } from "../vendor/root.ts";
import { SCENARIO_LOADER_SITES, scanAuthoredSources, scanSource } from "./dispatch-scanner.ts";

/** Temporary fixture roots; the design forbids /tmp, so everything lives under /mnt/tmp. */
const TMP_BASE = "/mnt/tmp";
const ROOT = vendorRepoRoot();

/** A manifest entry as the scanner sees it: the rule decides which lines are authored. */
function manifestEntry(entry: {
  readonly vendoredPath: string;
  readonly transformedRegion: string;
  readonly role?: string;
}): string {
  return JSON.stringify({
    ...(entry.role === undefined ? {} : { role: entry.role }),
    upstreamPath: "src/upstream-placeholder.ts",
    upstreamSha256: "0".repeat(64),
    vendoredPath: entry.vendoredPath,
    transformedRegion: entry.transformedRegion,
    vendoredSha256: "0".repeat(64),
  });
}

interface SourceTree {
  readonly root: string;
  dispose(): void;
}

function makeSourceTree(files: Readonly<Record<string, string>>): SourceTree {
  const root = mkdtempSync(join(TMP_BASE, "pi-workflow-simulator-scan-"));
  try {
    for (const [path, content] of Object.entries(files)) {
      const absolute = join(root, path);
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, content);
    }
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

test("authored sources never import a real dispatch, host extension or network client", () => {
  const scan = scanAuthoredSources(ROOT);
  // Non-vacuous: the scanner must really see the contract surface it claims to guard.
  assert.ok(scan.files.length >= 5, `expected to scan the authored surface, saw ${scan.files.length} files`);
  assert.ok(scan.files.includes("src/contracts/verdict.ts"));
  assert.ok(scan.files.includes("src/vendor/manifest.ts"));
  assert.deepEqual(scan.findings, []);
  // The whole-file half of the domain stops at the vendored tree, whose *body* is
  // copied bytes. Its authored regions are the separate dimension below, which is
  // the part review WCN-P3 found missing.
  assert.ok(
    scan.files.every((file) => !file.startsWith("src/vendor/pi-subagents/")),
    "the verbatim upstream body is out of the whole-file domain",
  );
  assert.deepEqual(
    scan.regions.map((region) => `${region.kind} ${region.path}${region.kind === "header" ? `:${region.lines}` : ""}`),
    [
      "header src/vendor/pi-subagents/runs/shared/acceptance.ts:2",
      "header src/vendor/pi-subagents/agent-names.ts:1",
      "header src/vendor/pi-subagents/workflows/host-command.ts:2",
      "file src/vendor/pi-subagents/index.ts",
      "header src/vendor/pi-subagents/workflows/workflow-resources.ts:2",
    ],
    "every authored region the manifest declares inside the vendored tree must be scanned",
  );
});

test("the guard detects every forbidden shape, including formatter-style multi-line imports", () => {
  const cases: readonly { readonly file: string; readonly source: string; readonly rule: string }[] = [
    { file: "single-line.ts", source: 'import { execSync } from "node:child_process";', rule: "static-module-specifier/child-process" },
    // The layout every formatter emits for a multi-name import: the pre-AST regex
    // scanner could not match it at all (reviewer R1 P1-1).
    {
      file: "multi-line.ts",
      source: 'import {\n  execSync,\n  spawnSync,\n} from "node:child_process";',
      rule: "static-module-specifier/child-process",
    },
    { file: "side-effect.ts", source: 'import "node:child_process";', rule: "side-effect-module-specifier/child-process" },
    { file: "require.cjs", source: 'const cp = require("child_process");', rule: "require-module-specifier/child-process" },
    { file: "export-from.ts", source: 'export * from "pi-subagents/workflows";', rule: "export-module-specifier/upstream-package" },
    {
      file: "multi-line-export.ts",
      source: 'export {\n  kernel,\n} from "pi-subagents/workflows";',
      rule: "export-module-specifier/upstream-package",
    },
    { file: "dynamic.ts", source: 'const { run } = await import("pi-subagents");', rule: "dynamic-module-specifier/upstream-package" },
    // Laundered specifier: a module-level const alias over string concatenation.
    {
      file: "concat-alias.ts",
      source: 'const target = "node:" + "child_process";\nawait import(target);',
      rule: "dynamic-module-specifier/child-process",
    },
    { file: "template.ts", source: "await import(`node:child_process`);", rule: "dynamic-module-specifier/child-process" },
    {
      file: "builtin-module.ts",
      source: 'process.getBuiltinModule("child_process").execSync("id");',
      rule: "builtin-module-specifier/child-process",
    },
    { file: "module-enabler.ts", source: 'import { createRequire } from "node:module";', rule: "static-module-specifier/dispatch-enabler" },
    // Runtime-compiled code is unauditable, so it is refused outright.
    { file: "eval.ts", source: 'const mod = eval("import(\\"node:child_process\\")");', rule: "dynamic-code/eval" },
    { file: "function-ctor.ts", source: 'const load = new Function("return import(\'node:child_process\')");', rule: "dynamic-code/eval" },
    { file: "http.ts", source: 'import http from "node:http";', rule: "static-module-specifier/http-client" },
    {
      file: "host-extension.ts",
      source: 'import { fetchTool } from "@earendil-works/pi-coding-agent";',
      rule: "static-module-specifier/host-extension",
    },
    { file: "network.ts", source: 'const response = await fetch("https://example.test");', rule: "network-call/fetch" },
    // Laundered network primitive: computed member access on a global object.
    {
      file: "global-alias.mjs",
      source: 'const load = globalThis["fetch"];\nload("https://example.test");',
      rule: "network-global/fetch",
    },
    { file: "computed-global.ts", source: 'const load = globalThis["fe" + "tch"];', rule: "network-global/fetch" },
    { file: "socket.ts", source: 'const socket = new WebSocket("wss://example.test");', rule: "network-global/WebSocket" },
    // A specifier the scanner cannot read is a finding, never a pass.
    { file: "runtime-only.ts", source: "const target = pick();\nawait import(target);", rule: "dynamic-module-specifier/unresolved" },
  ];
  for (const { file, source, rule } of cases) {
    const findings = scanSource(source, file);
    assert.ok(
      findings.some((finding) => finding.rule === rule),
      `expected rule ${rule} for ${file}, saw ${JSON.stringify(findings)}`,
    );
  }
});

test("the scanned domain is exactly what Node can load from authored src", () => {
  const tree = makeSourceTree({
    "src/contracts/clean.ts": "export const VERDICTS = 4;\n",
    // The exact shape of the reviewer's M2 escape, scanned end to end.
    "src/contracts/leak.ts": 'import {\n  execSync,\n} from "node:child_process";\n',
    "src/escape.mjs": 'const response = await fetch("https://example.test");\n',
    "src/legacy.cjs": 'const cp = require("node:child_process");\n',
    // `import type` is erased before parse: a type-only edge cannot dispatch.
    "src/typed.mts": 'import type { Leaked } from "node:child_process";\nexport const value: Leaked | null = null;\n',
    "src/vendor/manifest.ts": "export const VENDOR_TREE_DIR = 'src/vendor/pi-subagents';\n",
    // Same shape inside the excluded subtree: copied bytes, not authored code. The
    // entry records it verbatim, so no line of it is an authored region.
    "src/vendor/manifest/kernel.json": manifestEntry({
      vendoredPath: "src/vendor/pi-subagents/workflows/kernel.ts",
      transformedRegion: "verbatim",
    }),
    "src/vendor/pi-subagents/workflows/kernel.ts": 'const response = await fetch("https://example.test");\n',
    // Not a loadable module: outside the domain by construction.
    "src/notes.md": 'fetch("https://example.test");\n',
  });
  try {
    const scan = scanAuthoredSources(tree.root);
    assert.deepEqual(scan.files, [
      "src/contracts/clean.ts",
      "src/contracts/leak.ts",
      "src/escape.mjs",
      "src/legacy.cjs",
      "src/typed.mts",
      "src/vendor/manifest.ts",
    ]);
    assert.deepEqual(
      scan.findings.map((finding) => `${finding.file}:${finding.rule}`),
      [
        "src/contracts/leak.ts:static-module-specifier/child-process",
        "src/escape.mjs:network-call/fetch",
        "src/legacy.cjs:require-module-specifier/child-process",
      ],
    );
    // A verbatim entry has no authored region: the upstream body stays out.
    assert.deepEqual(scan.regions, []);
  } finally {
    tree.dispose();
  }
});

test("a declared import header is inside the guard's domain", () => {
  // Review B1 / WCN-P3: the header is the only authored region of a vendored file,
  // so a guard that skips the whole vendored tree skips exactly the bytes a lane
  // can still write. The boundary comes from the manifest rule, never from a line
  // number guessed here.
  const tree = makeSourceTree({
    "src/contracts/clean.ts": "export const VERDICTS = 4;\n",
    "src/vendor/manifest/leaked.json": manifestEntry({
      vendoredPath: "src/vendor/pi-subagents/leaked.ts",
      // header=1: line 1 is authored, everything below it is upstream bytes.
      transformedRegion: "extract header=1 lines=3-3",
    }),
    "src/vendor/pi-subagents/leaked.ts": [
      'import { execSync } from "node:child_process";',
      'const upstream = await fetch("https://example.test");',
      "",
    ].join("\n"),
  });
  try {
    const scan = scanAuthoredSources(tree.root);
    assert.deepEqual(scan.regions, [{ path: "src/vendor/pi-subagents/leaked.ts", kind: "header", lines: 1 }]);
    assert.deepEqual(
      scan.findings.map((finding) => `${finding.file}:${finding.line}:${finding.rule}`),
      ["src/vendor/pi-subagents/leaked.ts:1:static-module-specifier/child-process"],
      "the authored header must be scanned; the upstream line below it must not be",
    );
  } finally {
    tree.dispose();
  }
});

test("the guard ignores mentions that are not module specifiers", () => {
  const harmless = [
    "// pi-subagents is the compatibility source; we never import it here.",
    'const manifestDir = "src/vendor/pi-subagents";',
    'import type { PreflightResult } from "./preflight.ts";',
  ].join("\n");
  assert.deepEqual(scanSource(harmless, "harmless.ts"), []);
});

/**
 * Lane B2 (pi-workflow-simulator#20 item 2): the CLI has to import the scenario file
 * the user named, which is the one specifier no static scan can resolve.
 *
 * The exemption is pinned on three coordinates and proven load-bearing in both
 * directions: the real loader is clean *because* the declaration covers it, and it
 * is red the moment the declaration is removed. A guard that only proved the first
 * half could be passing because nothing was ever scanned.
 */
const SCENARIO_LOADER_FILE = "src/cli/load-scenario.ts";

test("there is no scenario loader exemption any more, and an unresolvable specifier is still a finding", () => {
  // pi-workflow-simulator#68 deleted the loader this exemption existed for. The
  // declaration list stays (empty) so that adding a site is a reviewed edit, and the
  // guard keeps its teeth: the exact shape the loader had is now a finding on its own.
  assert.deepEqual(SCENARIO_LOADER_SITES, []);
  assert.equal(existsSync(join(ROOT, SCENARIO_LOADER_FILE)), false, "the retired loader must not exist as a file");

  // Non-vacuous control: the loader's own shape, scanned at its own path, is now red.
  const retiredShape = 'export async function loadScenarioModule(path) {\n  return await import(path);\n}\n';
  assert.deepEqual(
    scanSource(retiredShape, SCENARIO_LOADER_FILE).map((finding) => finding.rule),
    ["dynamic-module-specifier/unresolved"],
    "with no declared site, an unresolvable dynamic import is a finding wherever it appears",
  );

  const scan = scanAuthoredSources(ROOT);
  assert.ok(scan.files.length >= 54, "the scanned domain may only grow, saw " + String(scan.files.length) + " files");
  assert.ok(scan.files.includes("src/contracts/verdict.ts"), "the scanner still sees the contract surface it guards");
  assert.deepEqual(scan.findings, []);
});

test("a runtime-built specifier cannot be laundered through file, function or expression shape", () => {
  // The retired exemption was the one place a runtime specifier could pass
  // (pi-workflow-simulator#68). These controls prove it cannot come back in a
  // neighbouring shape: with no site declared, every spelling of "import something
  // computed" is a finding.
  const loaderFunction = (expression: string): string =>
    "export async function loadScenarioModule(path) {\n  return " + expression + ";\n}\n";

  // Every control is a finding for a reason the guard names, and the reason is never
  // "the file happens to be the once-exempt one".
  const cases: readonly { readonly name: string; readonly file: string; readonly source: string }[] = [
    { name: "the same shape in another file", file: "src/cli/other.ts", source: loaderFunction("await import(path)") },
    { name: "a template literal built from the parameter", file: SCENARIO_LOADER_FILE, source: loaderFunction("await import(`" + "$" + "{path}`)") },
    { name: "a call result", file: SCENARIO_LOADER_FILE, source: loaderFunction("await import(resolve(path))") },
    { name: "a property of the parameter", file: SCENARIO_LOADER_FILE, source: loaderFunction("await import(path.href)") },
    {
      name: "a different parameter of the same function",
      file: SCENARIO_LOADER_FILE,
      source: "export async function loadScenarioModule(path, other) {\n  return import(other);\n}\n",
    },
    {
      name: "a second import in a different function of the same file",
      file: SCENARIO_LOADER_FILE,
      source: loaderFunction("await import(path)") + "async function other(path) {\n  return import(path);\n}\n",
    },
    {
      name: "a static forbidden specifier next to the allowed one",
      file: SCENARIO_LOADER_FILE,
      source: 'export async function loadScenarioModule(path) {\n  await import("node:child_process");\n  return import(path);\n}\n',
    },
  ];

  for (const { name, file, source } of cases) {
    const rules = scanSource(source, file).map((finding) => finding.rule);
    assert.ok(rules.length > 0, name + " must still be a finding");
    assert.ok(
      rules.every((rule) => rule === "dynamic-module-specifier/unresolved" || rule === "dynamic-module-specifier/child-process"),
      name + " reported " + JSON.stringify(rules),
    );
  }
  // The case that must now keep *both* rules: with no exemption, the forbidden
  // static specifier *and* the runtime-built one are both reported.
  assert.deepEqual(
    scanSource(cases[cases.length - 1]?.source ?? "", SCENARIO_LOADER_FILE).map((finding) => finding.rule),
    ["dynamic-module-specifier/child-process", "dynamic-module-specifier/unresolved"],
    "a forbidden static specifier is never exempted, and neither is a runtime specifier",
  );
});
test("the vendored tree contains exactly the manifest-registered files", () => {
  // Path census only. The digest dimension of the same fact source is gated in
  // `test/guards/vendor-manifest.test.ts` against the repository root.
  const manifest = loadVendorManifest(ROOT);
  const files = listVendoredFiles(ROOT);
  const registered = new Set(manifest.map((entry) => entry.vendoredPath));
  const present = new Set(files.map((file) => file.path));
  for (const path of present) assert.ok(registered.has(path), `unregistered vendored file: ${path}`);
  for (const path of registered) assert.ok(present.has(path), `manifest entry without a vendored file: ${path}`);
});
