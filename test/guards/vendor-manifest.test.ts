import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { VendorManifestEntry } from "../../src/vendor/manifest.ts";
import {
  assertVendorManifestComplete,
  auditVendorManifest,
  listVendoredFiles,
  loadVendorManifest,
  parseVendorManifestEntry,
  sha256Bytes,
  vendorRoot,
} from "../../src/vendor/manifest.ts";
import { provenanceProblems } from "./provenance.ts";

/** Temporary fixture root; the design forbids /tmp, so everything lives under /mnt/tmp. */
const TMP_BASE = "/mnt/tmp";
const TREE = "src/vendor/pi-subagents";

interface Fixture {
  readonly root: string;
  addVendored(relativePath: string, content: string): VendoredFileFixture;
  addEntry(name: string, entry: VendorManifestEntry): void;
  dispose(): void;
}

interface VendoredFileFixture {
  readonly path: string;
  readonly sha256: string;
}

function makeFixture(): Fixture {
  const root = mkdtempSync(join(TMP_BASE, "pi-workflow-simulator-manifest-"));
  mkdirSync(join(root, "src/vendor/manifest"), { recursive: true });
  mkdirSync(join(root, TREE, "workflows"), { recursive: true });
  mkdirSync(join(root, "src/contracts"), { recursive: true });
  return {
    root,
    addVendored(relativePath, content) {
      const path = `${TREE}/${relativePath}`;
      writeFileSync(join(root, path), content);
      return { path, sha256: sha256Bytes(content) };
    },
    addEntry(name, entry) {
      writeFileSync(join(root, "src/vendor/manifest", name), JSON.stringify(entry));
    },
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function entryFor(file: VendoredFileFixture, upstreamPath: string): VendorManifestEntry {
  return {
    upstreamPath,
    upstreamSha256: sha256Bytes(`upstream:${upstreamPath}`),
    vendoredPath: file.path,
    transformedRegion: "import header only",
    vendoredSha256: file.sha256,
  };
}

test("a complete manifest reconciles with the vendored tree in both directions", () => {
  const fixture = makeFixture();
  try {
    const workflow = fixture.addVendored("workflows/scripted-workflow.ts", "export const kernel = 1;\n");
    fixture.addEntry("scripted-workflow.json", entryFor(workflow, "src/workflows/scripted-workflow.ts"));

    assert.deepEqual(auditVendorManifest(loadVendorManifest(fixture.root), listVendoredFiles(fixture.root)), []);
    assert.doesNotThrow(() => assertVendorManifestComplete({ root: fixture.root }));
  } finally {
    fixture.dispose();
  }
});

test("an unregistered vendored file is named and fails the completeness gate", () => {
  const fixture = makeFixture();
  try {
    const registered = fixture.addVendored("workflows/a.ts", "export const a = 1;\n");
    fixture.addEntry("a.json", entryFor(registered, "src/workflows/a.ts"));
    const orphanFile = fixture.addVendored("workflows/b.ts", "export const b = 2;\n");

    const problems = auditVendorManifest(loadVendorManifest(fixture.root), listVendoredFiles(fixture.root));
    assert.ok(problems.includes(`vendored file has no manifest entry: ${orphanFile.path}`), problems.join("; "));
    assert.throws(() => assertVendorManifestComplete({ root: fixture.root }), new RegExp(orphanFile.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    fixture.dispose();
  }
});

test("a digest mismatch between manifest and bytes is a failure", () => {
  const fixture = makeFixture();
  try {
    const file = fixture.addVendored("workflows/a.ts", "export const a = 1;\n");
    fixture.addEntry("a.json", { ...entryFor(file, "src/workflows/a.ts"), vendoredSha256: sha256Bytes("tampered") });
    const problems = auditVendorManifest(loadVendorManifest(fixture.root), listVendoredFiles(fixture.root));
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /digest mismatch/u);
  } finally {
    fixture.dispose();
  }
});

test("an entry without a vendored file is a failure", () => {
  const fixture = makeFixture();
  try {
    fixture.addEntry("ghost.json", {
      upstreamPath: "src/workflows/ghost.ts",
      upstreamSha256: sha256Bytes("ghost"),
      vendoredPath: `${TREE}/workflows/ghost.ts`,
      transformedRegion: "import header only",
      vendoredSha256: sha256Bytes("ghost"),
    });
    const problems = auditVendorManifest(loadVendorManifest(fixture.root), listVendoredFiles(fixture.root));
    assert.deepEqual(problems, [`manifest entry points at a missing vendored file: ${TREE}/workflows/ghost.ts`]);
  } finally {
    fixture.dispose();
  }
});

test("duplicate manifest entries are rejected", () => {
  const fixture = makeFixture();
  try {
    const file = fixture.addVendored("workflows/a.ts", "export const a = 1;\n");
    const entry = entryFor(file, "src/workflows/a.ts");
    fixture.addEntry("a.json", entry);
    fixture.addEntry("a-copy.json", entry);
    const problems = auditVendorManifest(loadVendorManifest(fixture.root), listVendoredFiles(fixture.root));
    assert.ok(problems.includes(`duplicate manifest entry for ${file.path}`), problems.join("; "));
  } finally {
    fixture.dispose();
  }
});

test("authored files outside the vendored tree need no manifest entry", () => {
  const fixture = makeFixture();
  try {
    writeFileSync(join(fixture.root, "src/contracts/verdict.ts"), "export const VERDICTS = 4;\n");
    const problems = auditVendorManifest(loadVendorManifest(fixture.root), listVendoredFiles(fixture.root));
    assert.deepEqual(problems, []);
    assert.ok(listVendoredFiles(fixture.root).every((file) => file.path.startsWith(`${TREE}/`)));
  } finally {
    fixture.dispose();
  }
});

test("the repository vendored tree reconciles with its manifest, digests included", () => {
  const root = vendorRoot();
  const entries = loadVendorManifest(root);
  const files = listVendoredFiles(root);
  // A0 stage: the vendored tree is empty by design (A1 lands the first copied
  // bytes). The gate is already wired to the repository root, so the digest
  // comparison turns live for every file that arrives; the equality below is the
  // stage sentinel that keeps "one entry per vendored file" true across that
  // handover instead of leaving the census as an empty formality.
  assert.equal(files.length, entries.length, "A0: an empty vendored tree must have an empty manifest");
  assert.deepEqual(provenanceProblems(root), []);
  assert.doesNotThrow(() => assertVendorManifestComplete({ root }));
});

test("the repository provenance gate bites: a stale digest fails at the gate entry point", () => {
  // Same entry point as the repository-root gate above, aimed at a fixture root:
  // if the digest comparison ever stopped running, this proof would go green and
  // the production assertion would be a path census wearing a provenance label.
  const fixture = makeFixture();
  try {
    const file = fixture.addVendored("workflows/stale.ts", "export const a = 1;\n");
    fixture.addEntry("stale.json", { ...entryFor(file, "src/workflows/stale.ts"), vendoredSha256: sha256Bytes("tampered") });

    const problems = provenanceProblems(fixture.root);
    assert.ok(
      problems.some((problem) => problem.includes("digest mismatch") && problem.includes(file.path)),
      `expected a digest mismatch for ${file.path}, saw ${problems.join("; ")}`,
    );
    assert.throws(() => assertVendorManifestComplete({ root: fixture.root }), /digest mismatch/u);
  } finally {
    fixture.dispose();
  }
});

test("malformed entries are rejected at parse time", () => {
  const base = {
    upstreamPath: "src/workflows/a.ts",
    upstreamSha256: sha256Bytes("a"),
    vendoredPath: `${TREE}/workflows/a.ts`,
    transformedRegion: "import header only",
    vendoredSha256: sha256Bytes("a"),
  };
  assert.throws(() => parseVendorManifestEntry({ ...base, vendoredSha256: "abc" }, "bad.json"), /sha256/u);
  assert.throws(() => parseVendorManifestEntry({ ...base, vendoredPath: "src/contracts/verdict.ts" }, "bad.json"), /must live under/u);
  assert.throws(() => parseVendorManifestEntry({ ...base, transformedRegion: "  " }, "bad.json"), /transformedRegion/u);
  assert.throws(() => parseVendorManifestEntry("not-an-object", "bad.json"), /must be a JSON object/u);
  assert.doesNotThrow(() => parseVendorManifestEntry(base, "good.json"));
});
