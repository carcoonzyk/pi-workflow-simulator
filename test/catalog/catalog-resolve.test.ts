import test from "node:test";
import assert from "node:assert/strict";
import { resolveCatalogReference } from "../../src/catalog/resolve.ts";
import { verifyCatalogSnapshot } from "../../src/catalog/verify.ts";
import type { CatalogIndexEntry } from "../../src/catalog/types.ts";
import type { JsonScenarioIdentityV2 } from "../../src/scenario/json/types.ts";
import { CATALOG_SINGLE_RELATIVE, catalogEvidence, makeV2Fixture } from "../report/v2-fixtures.ts";

/**
 * `catalogId` resolution and the runtime cross-check (delivery contract #45 §3).
 *
 * The separation is the whole point: the index only says *where to look*, and the
 * run still has to prove that the bytes it read are the bytes the index promised.
 * The cross-check is therefore tested against a **deliberately stale index**, which
 * is the only shape in which "the index is not the content source of truth" can be
 * shown to be true rather than asserted.
 */
const ENTRY: CatalogIndexEntry = {
  reference: "workflow-closeout/single-case",
  path: "scenarios/catalog/workflow-closeout/one.scenario.json",
  sha256: "a".repeat(64),
  case: "single-case",
};

/** Issue codes of a *document* refusal; a usage refusal is a different kind and has none. */
function issuesOf(outcome: ReturnType<typeof resolveCatalogReference>): readonly string[] {
  if (outcome.ok) return [];
  return "usage" in outcome ? [`usage:${outcome.usage.code}`] : outcome.issues.map((issue) => issue.code);
}

function identityOf(overrides: Partial<JsonScenarioIdentityV2> = {}): JsonScenarioIdentityV2 {
  return {
    path: "/mnt/tmp/pkg/scenarios/catalog/workflow-closeout/one.scenario.json",
    contractVersion: 2,
    sha256: "a".repeat(64),
    sourceKind: "catalog",
    reference: "workflow-closeout/single-case",
    ...overrides,
  };
}

/** The identity a file would really produce, through A1's loader. */
async function realIdentity(relativePath: string): Promise<JsonScenarioIdentityV2> {
  const fixture = makeV2Fixture();
  try {
    await fixture.reportInput(relativePath);
    const ran = await fixture.runReal(relativePath);
    return ran.scenario.identity;
  } finally {
    fixture.dispose();
  }
}

test("a catalogId resolves through the index to the package-relative path", () => {
  const fixture = makeV2Fixture();
  try {
    fixture.writeCatalog("workflow-closeout/one.scenario.json", { ...fixture.base.single(), ...catalogEvidence() });
    fixture.writeIndex([ENTRY]);
    const resolved = resolveCatalogReference({ packageRoot: fixture.packageRoot, catalogId: "workflow-closeout/single-case" });
    assert.equal(resolved.ok, true);
    if (resolved.ok) {
      assert.equal(resolved.resolved.path, `${fixture.packageRoot}/${ENTRY.path}`);
      assert.deepEqual(resolved.resolved.entry, ENTRY);
    }
  } finally {
    fixture.dispose();
  }
});

test("an absent, unreadable or malformed index is a named refusal", () => {
  const fixture = makeV2Fixture();
  try {
    assert.deepEqual(issuesOf(resolveCatalogReference({ packageRoot: fixture.packageRoot, catalogId: "a/b" })), ["unreadable-source"], "no index yet");
    fixture.writeIndexRaw("{ not json");
    assert.deepEqual(issuesOf(resolveCatalogReference({ packageRoot: fixture.packageRoot, catalogId: "a/b" })), ["malformed-json"]);
    fixture.writeIndexRaw(`${JSON.stringify({ indexVersion: 1, contractVersion: 2, scenarios: [ENTRY, ENTRY] })}\n`);
    assert.ok(issuesOf(resolveCatalogReference({ packageRoot: fixture.packageRoot, catalogId: "a/b" })).includes("duplicate-selector"));
  } finally {
    fixture.dispose();
  }
});

test("an unknown catalogId lists what the index does carry", () => {
  const fixture = makeV2Fixture();
  try {
    fixture.writeIndex([ENTRY]);
    const resolved = resolveCatalogReference({ packageRoot: fixture.packageRoot, catalogId: "workflow-closeout/other-case" });
    assert.deepEqual(issuesOf(resolved), ["invalid-value"]);
    if (!resolved.ok && "issues" in resolved) {
      assert.match(resolved.issues[0]?.message ?? "", /workflow-closeout\/single-case/u, "the refusal names the published references");
      assert.equal(resolved.issues[0]?.pointer, "/scenarios");
    }
  } finally {
    fixture.dispose();
  }
});

test("an index path that escapes the package is refused before anything is read", () => {
  const fixture = makeV2Fixture();
  try {
    fixture.writeIndexRaw(
      `${JSON.stringify({ indexVersion: 1, contractVersion: 2, scenarios: [{ ...ENTRY, path: "scenarios/catalog/../../../etc/passwd.scenario.json" }] })}\n`,
    );
    assert.deepEqual(issuesOf(resolveCatalogReference({ packageRoot: fixture.packageRoot, catalogId: ENTRY.reference })), ["invalid-path"]);
  } finally {
    fixture.dispose();
  }
});

test("a missing catalog file is a refusal at resolution, not a crash at run", () => {
  const fixture = makeV2Fixture();
  try {
    fixture.writeIndex([ENTRY]);
    const resolved = resolveCatalogReference({ packageRoot: fixture.packageRoot, catalogId: ENTRY.reference });
    assert.deepEqual(issuesOf(resolved), ["unreadable-source"]);
  } finally {
    fixture.dispose();
  }
});

test("the run must prove the bytes match the index: a stale digest fails closed", () => {
  const identity = identityOf();
  assert.deepEqual(verifyCatalogSnapshot(ENTRY, identity).ok, true, "an index that matches the bytes is accepted");
  const stale = verifyCatalogSnapshot(ENTRY, identityOf({ sha256: "b".repeat(64) }));
  assert.equal(stale.ok, false);
  if (!stale.ok) {
    assert.match(stale.issues[0]?.message ?? "", /sha256/u);
    assert.equal(stale.issues[0]?.pointer, "/scenarios");
  }
});

test("the run re-derives the reference from the document, so a renamed entry fails closed", () => {
  const renamed = verifyCatalogSnapshot(ENTRY, identityOf({ reference: "workflow-closeout/renamed" }));
  assert.equal(renamed.ok, false);
  if (!renamed.ok) assert.equal(renamed.issues[0]?.code, "invalid-value");
});

test("a draft identity can never satisfy a catalog entry", () => {
  const draft = verifyCatalogSnapshot(ENTRY, identityOf({ sourceKind: "draft" }));
  assert.equal(draft.ok, false);
  if (!draft.ok) assert.equal(draft.issues[0]?.code, "invalid-value");
});

test("an index entry may name a pack, and the entry's own case decides who matches", () => {
  const packEntry: CatalogIndexEntry = {
    reference: "workflow-closeout/carrier-pack",
    path: "scenarios/catalog/workflow-closeout/pack.pack.json",
    sha256: "a".repeat(64),
    case: "passing",
  };
  const selected = verifyCatalogSnapshot(packEntry, identityOf({ reference: "workflow-closeout/carrier-pack--passing" }));
  assert.equal(selected.ok, true, "the entry's case extends the pack reference with --<case>");
  const wrongCase = verifyCatalogSnapshot(packEntry, identityOf({ reference: "workflow-closeout/carrier-pack--failing" }));
  assert.equal(wrongCase.ok, false, "a run of another case never satisfies this entry");
  const unrelated = verifyCatalogSnapshot(packEntry, identityOf({ reference: "workflow-closeout/other-pack--passing" }));
  assert.equal(unrelated.ok, false);
});

test("the identity used by the cross-check is the one a real run produces", async () => {
  const fixture = makeV2Fixture();
  try {
    const written = fixture.writeCatalog("workflow-closeout/one.scenario.json", { ...fixture.base.single(), ...catalogEvidence() });
    const ran = await fixture.runReal(written.relPath);
    const entry: CatalogIndexEntry = {
      reference: ran.scenario.identity.reference,
      path: written.relPath,
      sha256: ran.scenario.identity.sha256,
      case: ran.scenario.document.meta.name,
    };
    assert.deepEqual(verifyCatalogSnapshot(entry, ran.scenario.identity), { ok: true });
    assert.equal(verifyCatalogSnapshot({ ...entry, sha256: "0".repeat(64) }, ran.scenario.identity).ok, false);
    void realIdentity;
    void CATALOG_SINGLE_RELATIVE;
  } finally {
    fixture.dispose();
  }
});
