import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { VendorManifestEntry } from "../../src/vendor/manifest.ts";
import { auditVendorManifest, listVendoredFiles, loadVendorManifest, sha256Bytes } from "../../src/vendor/manifest.ts";
import { provenanceProblems } from "./provenance.ts";
import { vendorRepoRoot } from "../vendor/root.ts";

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
    role: "vendored",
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
      role: "vendored",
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
  const root = vendorRepoRoot();
  const entries = loadVendorManifest(root);
  const files = listVendoredFiles(root);
  // One entry per vendored file, in both directions. A1 landed the first copied
  // bytes (the kernel plus its extractions) and one authored barrel, which is
  // why this count is no longer zero; the equality is what keeps the census
  // honest as each lane adds files.
  assert.equal(files.length, entries.length, "the vendored tree and the manifest must describe the same files");
  assert.deepEqual(provenanceProblems(root), []);
  assert.deepEqual(auditVendorManifest(entries, files), [], "the repository tree and its manifest reconcile in both directions");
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
    assert.deepEqual(
      auditVendorManifest(loadVendorManifest(fixture.root), listVendoredFiles(fixture.root)),
      [`vendored digest mismatch for ${file.path}: manifest ${sha256Bytes("tampered")}, actual ${file.sha256}`],
      "the gate's own composition names the stale digest, so a silent pass is impossible",
    );
  } finally {
    fixture.dispose();
  }
});

test("malformed entries are rejected by the loader the gate calls", () => {
  // The parser is module-internal (pi-workflow-simulator#95), so a refusal is asserted
  // where the gate asks for it: a manifest directory on disk, read by
  // `loadVendorManifest`. Four malformed shapes, one field each, all named.
  const base = {
    upstreamPath: "src/workflows/a.ts",
    upstreamSha256: sha256Bytes("a"),
    vendoredPath: `${TREE}/workflows/a.ts`,
    transformedRegion: "import header only",
    vendoredSha256: sha256Bytes("a"),
  };
  const cases: readonly { readonly name: string; readonly value: unknown; readonly problem: RegExp }[] = [
    { name: "a short digest", value: { ...base, vendoredSha256: "abc" }, problem: /sha256/u },
    { name: "an authored path", value: { ...base, vendoredPath: "src/contracts/verdict.ts" }, problem: /must live under/u },
    { name: "a blank region", value: { ...base, transformedRegion: "  " }, problem: /transformedRegion/u },
    { name: "a non-object", value: "not-an-object", problem: /must be a JSON object/u },
  ];
  for (const entry of cases) {
    const fixture = makeFixture();
    try {
      mkdirSync(join(fixture.root, "src/vendor/manifest"), { recursive: true });
      writeFileSync(join(fixture.root, "src/vendor/manifest/bad.json"), JSON.stringify(entry.value));
      assert.throws(
        () => loadVendorManifest(fixture.root),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, new RegExp(`vendor manifest src/vendor/manifest/bad\\.json: `), `${entry.name}: the refusal must name the file`);
          assert.match(error.message, entry.problem, entry.name);
          return true;
        },
        entry.name,
      );
    } finally {
      fixture.dispose();
    }
  }
  const good = makeFixture();
  try {
    writeFileSync(join(good.root, "src/vendor/manifest/good.json"), JSON.stringify(base));
    assert.equal(loadVendorManifest(good.root).length, 1, "the same entry parses when it is well formed");
  } finally {
    good.dispose();
  }
});
