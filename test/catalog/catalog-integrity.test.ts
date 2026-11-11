import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  catalogDocuments,
  renderCatalogIndex,
  verifyCatalogIndex,
  writeCatalogIndex,
  type CatalogIndex,
  type CatalogIndexEntry,
  type CatalogIndexVerification,
  type CatalogIndexWriteResult,
} from "../../src/catalog/index.ts";
import { buildCatalogIndex } from "../../src/catalog/build.ts";
import { compileScenarioCase } from "../../src/scenario/compile/index.ts";
import { CATALOG_INDEX_RELATIVE, catalogEvidence, makeV2Fixture, type V2Fixture } from "../report/v2-fixtures.ts";

/**
 * The build-time Catalog Index gate (delivery contract #45 section 3, contract #43
 * section 2; lane B4, ticket #59).
 *
 * Three failures must be *named*, not "some error": a duplicate effective
 * reference, a path that leaves the package, and an index whose recorded identity
 * (reference derived from the document's own meta, or the byte digest) no longer
 * describes the file it names. The fourth property is the reason the index exists
 * at all: it covers the **catalog only**, so editing a draft never invalidates it.
 *
 * Every test works on a real package root under /mnt/tmp and on real bytes; the
 * identities in play are the ones A1's loader and A3's compiler produce.
 */
const SHA = "a".repeat(64);
const SINGLE = "scenarios/catalog/workflow-closeout/one.scenario.json";
const PACK = "scenarios/catalog/workflow-closeout/carrier.pack.json";
const DRAFT = "scenarios/drafts/incident/run-1/single.scenario.json";

function sha256Of(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function codesOf(result: CatalogIndexVerification | CatalogIndexWriteResult): readonly string[] {
  return result.ok ? [] : result.issues.map((issue) => issue.code);
}

/** Refusals only, so a test that expects a reason fails loudly on a green verifier. */
function issuesOf(result: CatalogIndexVerification): readonly { readonly code: string; readonly message: string }[] {
  assert.equal(result.ok, false, "expected a refusal, got a passing verification");
  return result.ok ? [] : [...result.issues];
}

function teeth(reference: string): Record<string, unknown> {
  return {
    controls: [
      { kind: "mutation", scenario: reference, report: "/mnt/tmp/evidence/pi-workflow-simulator-v2/W6/B4/mutation.json", failedChecks: ["verdict-is-pass"] },
    ],
  };
}

/** One single scenario and one two-case pack: the two row shapes the index carries. */
function catalogFixture(): V2Fixture {
  const fixture = makeV2Fixture();
  const single = fixture.base.single();
  fixture.writeCatalog("workflow-closeout/one.scenario.json", { ...single, ...catalogEvidence() });
  fixture.base.write(
    PACK,
    fixture.base.pack(
      [fixture.base.packCase("passing", { teeth: teeth("workflow-closeout/carrier--passing") }), fixture.base.packCase("failing", { teeth: teeth("workflow-closeout/carrier--failing") })],
      {
        meta: {
          family: "workflow-closeout",
          carrier: "carrier",
          title: "Two cases",
          source: { kind: "incident", issues: ["pi-workflow-simulator#59"] },
          reviewRef: { issue: "pi-workflow-simulator#59", comment: 9600 },
        },
      },
    ),
  );
  return fixture;
}

function writeIndexFile(fixture: V2Fixture, entries: readonly CatalogIndexEntry[]): void {
  fixture.writeIndex(entries);
}

test("the index that is written is the builder's own output, and it verifies against the bytes", () => {
  const fixture = catalogFixture();
  try {
    const written = writeCatalogIndex({ packageRoot: fixture.packageRoot });
    assert.equal(written.ok, true, JSON.stringify(written));
    const indexPath = join(fixture.packageRoot, CATALOG_INDEX_RELATIVE);
    assert.equal(existsSync(indexPath), true, "the index is written at " + CATALOG_INDEX_RELATIVE);

    const built = buildCatalogIndex({ packageRoot: fixture.packageRoot, catalogRoot: fixture.catalogRoot });
    assert.equal(built.ok, true);
    if (!built.ok) return;
    // One writer, one format: the file on disk is byte-for-byte what the builder emits.
    assert.equal(readFileSync(indexPath, "utf8"), renderCatalogIndex(built.index));

    const verified = verifyCatalogIndex({ packageRoot: fixture.packageRoot });
    assert.equal(verified.ok, true, JSON.stringify(verified));
    if (!verified.ok) return;
    assert.equal(verified.rows, 3, "one row for the single scenario and one per pack case");
    assert.equal(verified.documents, 2, "two files carry those three rows");
    assert.equal(verified.indexPath, indexPath);
  } finally {
    fixture.dispose();
  }
});

test("a missing index is a named refusal that names the file and the command", () => {
  const fixture = catalogFixture();
  try {
    const issues = issuesOf(verifyCatalogIndex({ packageRoot: fixture.packageRoot }));
    assert.deepEqual(issues.map((issue) => issue.code), ["unreadable-source"]);
    assert.match(issues[0]?.message ?? "", /catalog\.index\.json/u);
    assert.match(issues[0]?.message ?? "", /npm run catalog:index/u, "the refusal says how to produce the index it wants");
  } finally {
    fixture.dispose();
  }
});

test("a stale digest is refused by name, and the message carries both digests", () => {
  const fixture = catalogFixture();
  try {
    const written = writeCatalogIndex({ packageRoot: fixture.packageRoot });
    assert.equal(written.ok, true);
    const indexed = JSON.parse(readFileSync(join(fixture.packageRoot, CATALOG_INDEX_RELATIVE), "utf8")) as CatalogIndex;
    const row = indexed.scenarios.find((entry) => entry.path === SINGLE);
    assert.ok(row !== undefined);

    // Same meta, different bytes: the identity stays, the content identity does not.
    const single = fixture.base.single();
    fixture.writeCatalog("workflow-closeout/one.scenario.json", { ...single, meta: { ...(single["meta"] as object), title: "edited after the index was built" }, ...catalogEvidence() });
    const actual = sha256Of(join(fixture.packageRoot, SINGLE));
    assert.notEqual(actual, row.sha256, "the fixture really changed the bytes");

    const issues = issuesOf(verifyCatalogIndex({ packageRoot: fixture.packageRoot }));
    assert.deepEqual(issues.map((issue) => issue.code), ["invalid-value"]);
    assert.match(issues[0]?.message ?? "", /sha256/u);
    assert.ok((issues[0]?.message ?? "").includes(row.sha256), "the refusal quotes the digest the index registered");
    assert.ok((issues[0]?.message ?? "").includes(actual), "the refusal quotes the digest the bytes actually have");
  } finally {
    fixture.dispose();
  }
});

test("an index whose reference no longer matches the document's meta is refused by name", () => {
  const fixture = catalogFixture();
  try {
    // The bytes are untouched (the digest agrees); only the *identity* disagrees:
    // the index claims workflow-closeout/two, the document's meta derives .../one.
    const sha = sha256Of(join(fixture.packageRoot, SINGLE));
    writeIndexFile(fixture, [
      { reference: "workflow-closeout/two", path: SINGLE, sha256: sha, case: "two" },
      { reference: "workflow-closeout/carrier", path: PACK, sha256: sha256Of(join(fixture.packageRoot, PACK)), case: "passing" },
      { reference: "workflow-closeout/carrier", path: PACK, sha256: sha256Of(join(fixture.packageRoot, PACK)), case: "failing" },
    ]);
    const issues = issuesOf(verifyCatalogIndex({ packageRoot: fixture.packageRoot }));
    assert.deepEqual(issues.map((issue) => issue.code), ["invalid-value"]);
    assert.match(issues[0]?.message ?? "", /meta/u, "the refusal points at the document's own meta, not at a file name");
    assert.match(issues[0]?.message ?? "", /workflow-closeout\/two/u);
  } finally {
    fixture.dispose();
  }
});

test("a duplicate effective reference or a duplicated path+case is refused before any file is read", () => {
  const fixture = catalogFixture();
  try {
    const sha = SHA;
    const secondFile = fixture.writeCatalog("workflow-closeout/twin.scenario.json", { ...fixture.base.single(), ...catalogEvidence() }).relPath;
    writeIndexFile(fixture, [
      { reference: "workflow-closeout/one", path: SINGLE, sha256: sha, case: "one" },
      { reference: "workflow-closeout/one", path: secondFile, sha256: sha, case: "one" },
    ]);
    let issues = issuesOf(verifyCatalogIndex({ packageRoot: fixture.packageRoot }));
    assert.ok(
      issues.some((issue) => issue.code === "duplicate-selector"),
      "two files publishing one logical identity is a refusal, saw " + JSON.stringify(issues.map((issue) => issue.code)),
    );

    // The same file+case twice is a conflict even when the references differ.
    writeIndexFile(fixture, [
      { reference: "workflow-closeout/carrier", path: PACK, sha256: sha, case: "passing" },
      { reference: "workflow-closeout/carrier", path: PACK, sha256: sha, case: "passing" },
    ]);
    issues = issuesOf(verifyCatalogIndex({ packageRoot: fixture.packageRoot }));
    assert.ok(
      issues.some((issue) => issue.code === "duplicate-selector" && /already registers case/u.test(issue.message)),
      "one path+case registered twice must be named, saw " + JSON.stringify(issues.map((issue) => issue.code)),
    );
  } finally {
    fixture.dispose();
  }
});

test("an index path that escapes the catalog is refused by name", () => {
  const fixture = catalogFixture();
  try {
    writeIndexFile(fixture, [{ reference: "workflow-closeout/one", path: "scenarios/catalog/../../etc/one.scenario.json", sha256: SHA, case: "one" }]);
    const issues = issuesOf(verifyCatalogIndex({ packageRoot: fixture.packageRoot }));
    assert.deepEqual(issues.map((issue) => issue.code), ["invalid-path"]);
    assert.match(issues[0]?.message ?? "", /\.\./u);
  } finally {
    fixture.dispose();
  }
});

test("coverage is checked in both directions: no orphan document, no orphan row", () => {
  const fixture = catalogFixture();
  try {
    const written = writeCatalogIndex({ packageRoot: fixture.packageRoot });
    assert.equal(written.ok, true);
    // A document published after the index was built is unreachable: it must be named.
    const late = fixture.writeCatalog("workflow-closeout/late.scenario.json", { ...fixture.base.single(), meta: { ...(fixture.base.single()["meta"] as object), name: "late" }, ...catalogEvidence() }).relPath;
    let issues = issuesOf(verifyCatalogIndex({ packageRoot: fixture.packageRoot }));
    assert.deepEqual(issues.map((issue) => issue.code), ["missing-required"]);
    assert.ok((issues[0]?.message ?? "").includes(late), "the refusal names the unregistered document");

    // The other direction: the index names a file that is not published. The late
    // document is removed first, so the only broken thing left is the dangling row.
    rmSync(join(fixture.packageRoot, late));
    const indexed = JSON.parse(readFileSync(join(fixture.packageRoot, CATALOG_INDEX_RELATIVE), "utf8")) as CatalogIndex;
    writeIndexFile(fixture, [
      ...indexed.scenarios,
      { reference: "workflow-closeout/ghost", path: "scenarios/catalog/workflow-closeout/ghost.scenario.json", sha256: SHA, case: "ghost" },
    ]);
    issues = issuesOf(verifyCatalogIndex({ packageRoot: fixture.packageRoot }));
    assert.deepEqual(issues.map((issue) => issue.code), ["unreadable-source"]);
    assert.match(issues[0]?.message ?? "", /ghost\.scenario\.json/u);
  } finally {
    fixture.dispose();
  }
});

test("the index covers the catalog only: a draft's new bytes need no rebuild", () => {
  const fixture = catalogFixture();
  try {
    fixture.base.write(DRAFT, fixture.base.single());
    const written = writeCatalogIndex({ packageRoot: fixture.packageRoot });
    assert.equal(written.ok, true, JSON.stringify(written));
    const indexPath = join(fixture.packageRoot, CATALOG_INDEX_RELATIVE);
    const indexBytes = readFileSync(indexPath);
    const draftPath = join(fixture.packageRoot, DRAFT);
    const firstSha = sha256Of(draftPath);
    const scoped = catalogDocuments(fixture.catalogRoot);
    assert.equal(scoped.length, 2, "the domain holds the single scenario and the pack, nothing else");
    assert.equal(scoped.includes(draftPath), false, "the index's domain is the catalog directory, where the draft does not appear");

    // Edit the draft: new bytes, new content identity, same index.
    fixture.base.write(DRAFT, { ...fixture.base.single(), meta: { ...(fixture.base.single()["meta"] as object), title: "second round" } });
    const secondSha = sha256Of(draftPath);
    assert.notEqual(secondSha, firstSha);
    assert.deepEqual(readFileSync(indexPath), indexBytes, "a draft edit must not require the index to be rebuilt");
    assert.equal(verifyCatalogIndex({ packageRoot: fixture.packageRoot }).ok, true);

    // And the draft pipeline reads the new bytes with no index involved at all.
    const compiled = compileScenarioCase({ path: draftPath });
    assert.equal(compiled.status, "compiled", JSON.stringify(compiled));
    if (compiled.status === "compiled") {
      assert.equal(compiled.scenario.identity.sha256, secondSha, "the draft's identity is the sha256 of the bytes on disk");
      assert.equal(compiled.scenario.identity.sourceKind, "draft");
    }
    // The contrast that gives this its teeth: the same edit under the catalog *is* a refusal.
    fixture.writeCatalog("workflow-closeout/one.scenario.json", { ...fixture.base.single(), meta: { ...(fixture.base.single()["meta"] as object), title: "edited" }, ...catalogEvidence() });
    assert.equal(verifyCatalogIndex({ packageRoot: fixture.packageRoot }).ok, false, "a catalog byte change is what the index has to describe");
  } finally {
    fixture.dispose();
  }
});

test("a refused build writes nothing, so the previous index stays byte-identical", () => {
  const fixture = catalogFixture();
  try {
    assert.equal(writeCatalogIndex({ packageRoot: fixture.packageRoot }).ok, true);
    const indexPath = join(fixture.packageRoot, CATALOG_INDEX_RELATIVE);
    const good = readFileSync(indexPath);
    // One broken document is enough: the builder refuses the whole index.
    fixture.base.writeRaw(SINGLE, '{"contractVersion": 2}\n');
    const refused = writeCatalogIndex({ packageRoot: fixture.packageRoot });
    assert.equal(refused.ok, false);
    assert.ok(codesOf(refused).length > 0);
    assert.deepEqual(readFileSync(indexPath), good, "a refused build must not replace the published index");
  } finally {
    fixture.dispose();
  }
});
