import test from "node:test";
import assert from "node:assert/strict";
import { listVendoredFiles, loadVendorManifest, vendorRoot } from "../../src/vendor/manifest.ts";
import { scanAuthoredSources, scanSource } from "./dispatch-scanner.ts";

const ROOT = vendorRoot();

test("authored sources never import a real dispatch, host extension or network client", () => {
  const scan = scanAuthoredSources(ROOT);
  // Non-vacuous: the scanner must really see the contract surface it claims to guard.
  assert.ok(scan.files.length >= 5, `expected to scan the authored surface, saw ${scan.files.length} files`);
  assert.ok(scan.files.includes("src/contracts/verdict.ts"));
  assert.ok(scan.files.includes("src/vendor/manifest.ts"));
  assert.deepEqual(scan.findings, []);
  assert.ok(scan.files.every((file) => !file.startsWith("src/vendor/pi-subagents/")), "the verbatim upstream tree is out of the authored domain");
});

test("the guard detects every forbidden shape (positive controls)", () => {
  const cases: readonly { readonly source: string; readonly rule: string }[] = [
    { source: 'import { execSync } from "node:child_process";', rule: "child-process" },
    { source: 'const cp = require("child_process");', rule: "child-process" },
    { source: 'import http from "node:http";', rule: "http-client" },
    { source: 'import { fetchTool } from "@earendil-works/pi-coding-agent";', rule: "host-extension" },
    { source: 'const { run } = await import("pi-subagents");', rule: "upstream-package" },
    { source: 'export * from "pi-subagents/workflows";', rule: "upstream-package" },
    { source: 'const response = await fetch("https://example.test");', rule: "network-fetch" },
  ];
  for (const { source, rule } of cases) {
    const findings = scanSource(source, "synthetic.ts");
    assert.ok(
      findings.some((finding) => finding.rule.includes(rule)),
      `expected rule ${rule} for source: ${source}`,
    );
  }
});

test("the guard ignores mentions that are not module specifiers", () => {
  const harmless = [
    '// pi-subagents is the compatibility source; we never import it here.',
    'const manifestDir = "src/vendor/pi-subagents";',
    'import type { PreflightResult } from "./preflight.ts";',
  ].join("\n");
  assert.deepEqual(scanSource(harmless, "harmless.ts"), []);
});

test("the vendored tree contains exactly the manifest-registered files", () => {
  const manifest = loadVendorManifest(ROOT);
  const files = listVendoredFiles(ROOT);
  const registered = new Set(manifest.map((entry) => entry.vendoredPath));
  const present = new Set(files.map((file) => file.path));
  for (const path of present) assert.ok(registered.has(path), `unregistered vendored file: ${path}`);
  for (const path of registered) assert.ok(present.has(path), `manifest entry without a vendored file: ${path}`);
});
