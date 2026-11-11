import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildCatalogIndex } from "../../src/catalog/build.ts";
import { parseCatalogIndex } from "../../src/catalog/document.ts";
import type { CatalogIndexEntry } from "../../src/catalog/types.ts";
import { catalogEvidence, makeV2Fixture, type V2Fixture } from "../report/v2-fixtures.ts";

/**
 * The Catalog Index document and its builder (delivery contract #45 section 3).
 *
 * Two properties are load-bearing and both are measured here: the index is a *closed*
 * document (unknown fields, bad paths, duplicate references and bad digests are
 * refused, not normalised), and the builder derives it from real bytes instead of
 * trusting a hand-written table.
 */
const SHA = "a".repeat(64);

function indexOf(entries: readonly CatalogIndexEntry[]): Record<string, unknown> {
  return { indexVersion: 1, contractVersion: 2, scenarios: entries };
}

function codes(value: unknown): readonly string[] {
  const parsed = parseCatalogIndex(value, "/mnt/tmp/index.json");
  return parsed.ok ? [] : parsed.issues.map((issue) => issue.code);
}

function catalogDocument(fixture: V2Fixture, relativeUnderCatalog: string, name?: string): string {
  const single = fixture.base.single();
  const meta = name === undefined ? single["meta"] : { ...(single["meta"] as object), name };
  const written = fixture.writeCatalog(relativeUnderCatalog, { ...single, meta, ...catalogEvidence() });
  return written.relPath;
}

test("a well-formed index parses into typed entries", () => {
  const parsed = parseCatalogIndex(
    indexOf([{ reference: "workflow-closeout/lost-verdict", path: "scenarios/catalog/workflow-closeout/lost-verdict.scenario.json", sha256: SHA, case: "lost-verdict" }]),
    "/mnt/tmp/index.json",
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.index.indexVersion, 1);
    assert.equal(parsed.index.contractVersion, 2);
    assert.deepEqual(parsed.index.scenarios, [
      { reference: "workflow-closeout/lost-verdict", path: "scenarios/catalog/workflow-closeout/lost-verdict.scenario.json", sha256: SHA, case: "lost-verdict" },
    ]);
  }
});

test("the index is a closed document: every malformed shape is refused by name", () => {
  const cases: readonly { readonly name: string; readonly value: unknown; readonly code: string }[] = [
    { name: "not an object", value: [], code: "invalid-type" },
    { name: "unknown top-level field", value: { ...indexOf([]), catalogVersion: 3 }, code: "unknown-field" },
    { name: "wrong indexVersion", value: { ...indexOf([]), indexVersion: 2 }, code: "invalid-value" },
    { name: "wrong contractVersion", value: { ...indexOf([]), contractVersion: 1 }, code: "invalid-value" },
    { name: "scenarios not an array", value: { ...indexOf([]), scenarios: {} }, code: "invalid-type" },
    { name: "unknown entry field", value: indexOf([{ reference: "a/b", path: "scenarios/catalog/a/b.scenario.json", sha256: SHA, case: "b", catalogVersion: 1 } as unknown as CatalogIndexEntry]), code: "unknown-field" },
    { name: "reference grammar", value: indexOf([{ reference: "Not A Reference", path: "scenarios/catalog/a/b.scenario.json", sha256: SHA, case: "b" }]), code: "invalid-value" },
    { name: "absolute path", value: indexOf([{ reference: "a/b", path: "/abs/scenarios/catalog/a/b.scenario.json", sha256: SHA, case: "b" }]), code: "invalid-path" },
    { name: "backslash path", value: indexOf([{ reference: "a/b", path: "scenarios\\catalog\\a\\b.scenario.json", sha256: SHA, case: "b" }]), code: "invalid-path" },
    { name: "traversal", value: indexOf([{ reference: "a/b", path: "scenarios/catalog/../../etc/b.scenario.json", sha256: SHA, case: "b" }]), code: "invalid-path" },
    { name: "empty segment", value: indexOf([{ reference: "a/b", path: "scenarios/catalog//b.scenario.json", sha256: SHA, case: "b" }]), code: "invalid-path" },
    { name: "not a scenario file", value: indexOf([{ reference: "a/b", path: "scenarios/catalog/a/b.json", sha256: SHA, case: "b" }]), code: "invalid-path" },
    { name: "outside the catalog", value: indexOf([{ reference: "a/b", path: "scenarios/drafts/a/b.scenario.json", sha256: SHA, case: "b" }]), code: "invalid-path" },
    { name: "digest", value: indexOf([{ reference: "a/b", path: "scenarios/catalog/a/b.scenario.json", sha256: "ABC", case: "b" }]), code: "invalid-value" },
  ];
  for (const entry of cases) {
    assert.ok(codes(entry.value).includes(entry.code), `${entry.name}: expected ${entry.code}, saw ${JSON.stringify(codes(entry.value))}`);
  }
});

test("an effective reference or a path+case registered twice is refused", () => {
  // Two single-scenario rows claiming one reference: their files differ, the identity does not.
  const sameReference = indexOf([
    { reference: "a/b", path: "scenarios/catalog/a/b.scenario.json", sha256: SHA, case: "b" },
    { reference: "a/b", path: "scenarios/catalog/x/b.scenario.json", sha256: "b".repeat(64), case: "b" },
  ]);
  assert.ok(codes(sameReference).includes("duplicate-selector"));
  // One pack file's case registered twice.
  const samePathCase = indexOf([
    { reference: "a/carrier", path: "scenarios/catalog/a/carrier.pack.json", sha256: SHA, case: "one" },
    { reference: "a/carrier", path: "scenarios/catalog/a/carrier.pack.json", sha256: "b".repeat(64), case: "one" },
  ]);
  assert.ok(codes(samePathCase).includes("duplicate-selector"));
  // The same pack with two different cases is the normal shape, not a conflict.
  const twoCases = indexOf([
    { reference: "a/carrier", path: "scenarios/catalog/a/carrier.pack.json", sha256: SHA, case: "one" },
    { reference: "a/carrier", path: "scenarios/catalog/a/carrier.pack.json", sha256: SHA, case: "two" },
  ]);
  assert.deepEqual(codes(twoCases), []);
});

test("the builder derives the index from the bytes on disk", () => {
  const fixture = makeV2Fixture();
  try {
    const first = catalogDocument(fixture, "workflow-closeout/one.scenario.json", "one");
    const second = catalogDocument(fixture, "workflow-closeout/two.scenario.json", "two");
    const built = buildCatalogIndex({ packageRoot: fixture.packageRoot, catalogRoot: fixture.catalogRoot });
    assert.equal(built.ok, true);
    if (!built.ok) return;
    assert.deepEqual(
      built.index.scenarios.map((entry) => entry.path),
      [first, second],
      "the index lists every catalog scenario, sorted by reference",
    );
    for (const entry of built.index.scenarios) {
      assert.equal(entry.sha256, createHash("sha256").update(readFileSync(`${fixture.packageRoot}/${entry.path}`)).digest("hex"), "the digest is the file's own sha256");
    }
    assert.equal(built.index.indexVersion, 1);
    assert.equal(built.index.contractVersion, 2);
  } finally {
    fixture.dispose();
  }
});

test("the builder refuses a duplicate reference and an invalid document", () => {
  const fixture = makeV2Fixture();
  try {
    catalogDocument(fixture, "a/one.scenario.json");
    catalogDocument(fixture, "b/one.scenario.json");
    const built = buildCatalogIndex({ packageRoot: fixture.packageRoot, catalogRoot: fixture.catalogRoot });
    assert.equal(built.ok, false, "two files claiming one meta reference is a promotion conflict");
    if (!built.ok) assert.ok(built.issues.some((issue) => issue.code === "duplicate-selector" || issue.code === "invalid-value"));

    const broken = makeV2Fixture();
    try {
      broken.writeCatalog("a/broken.scenario.json", { contractVersion: 2 });
      const second = buildCatalogIndex({ packageRoot: broken.packageRoot, catalogRoot: broken.catalogRoot });
      assert.equal(second.ok, false, "an invalid document is never registered");
      if (!second.ok) assert.ok(second.issues.length > 0);
    } finally {
      broken.dispose();
    }
  } finally {
    fixture.dispose();
  }
});

test("an unreadable catalog directory is reported, not silently indexed as empty", () => {
  const built = buildCatalogIndex({ packageRoot: "/mnt/tmp/pws-a4-absent-package", catalogRoot: "/mnt/tmp/pws-a4-absent-package/scenarios/catalog" });
  assert.equal(built.ok, false);
  if (!built.ok) assert.deepEqual(built.issues.map((issue) => issue.code), ["unreadable-source"]);
});
