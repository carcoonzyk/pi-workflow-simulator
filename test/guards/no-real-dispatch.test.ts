import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listVendoredFiles, loadVendorManifest, vendorRoot } from "../../src/vendor/manifest.ts";
import { scanAuthoredSources, scanSource } from "./dispatch-scanner.ts";

/** Temporary fixture roots; the design forbids /tmp, so everything lives under /mnt/tmp. */
const TMP_BASE = "/mnt/tmp";
const ROOT = vendorRoot();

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
