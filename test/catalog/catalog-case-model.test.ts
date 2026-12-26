import test from "node:test";
import assert from "node:assert/strict";
import { relative } from "node:path";
import { buildCatalogIndex } from "../../src/catalog/build.ts";
import { parseCatalogIndex } from "../../src/catalog/document.ts";
import { resolveCatalogReference } from "../../src/catalog/resolve.ts";
import type { CatalogIndexEntry } from "../../src/catalog/types.ts";
import { verifyCatalogSnapshot } from "../../src/catalog/verify.ts";
import { resolveJsonRequest } from "../../src/cli/json-request.ts";
import { packCaseReference } from "../../src/scenario/compile/reference.ts";
import type { JsonScenarioIdentityV2 } from "../../src/scenario/json/types.ts";
import { catalogEvidence, makeV2Fixture, type V2Fixture } from "../report/v2-fixtures.ts";

/**
 * Catalog case model (map #37 / contract #43 section 2, which revises the earlier
 * three-field index shape of #45 section 3):
 *
 * - "catalog.index 每项增加 case：单场景 case=meta.name，pack case=case.name；
 *    reference 与 path+case 均唯一";
 * - "catalogId 已含 case 禁止重复选择".
 *
 * A pack is *one file with N simulatible cases*, so the index must carry one entry
 * per case - otherwise a case can never be addressed through the published catalog
 * and the run silently falls back to "select the case yourself".
 */
const SHA = "a".repeat(64);
const PACK_PATH = "scenarios/catalog/workflow-closeout/carrier.pack.json";
const SINGLE_PATH = "scenarios/catalog/workflow-closeout/one.scenario.json";

function indexOf(entries: readonly unknown[]): Record<string, unknown> {
  return { indexVersion: 1, contractVersion: 2, scenarios: entries };
}

function codesOf(value: unknown): readonly string[] {
  const parsed = parseCatalogIndex(value, "/mnt/tmp/index.json");
  return parsed.ok ? [] : parsed.issues.map((issue) => issue.code);
}

function entry(overrides: Partial<CatalogIndexEntry> = {}): CatalogIndexEntry {
  return { reference: "workflow-closeout/carrier", path: PACK_PATH, sha256: SHA, case: "passing", ...overrides };
}

function identityOf(overrides: Partial<JsonScenarioIdentityV2> = {}): JsonScenarioIdentityV2 {
  return {
    path: "/mnt/tmp/pkg/" + PACK_PATH,
    contractVersion: 2,
    sha256: SHA,
    sourceKind: "catalog",
    reference: "workflow-closeout/carrier--passing",
    ...overrides,
  };
}

/** A catalog fixture with one single scenario and one two-case pack. */
function catalogFixture(): V2Fixture {
  const fixture = makeV2Fixture();
  const single = fixture.base.single();
  fixture.base.write("scenarios/catalog/workflow-closeout/one.scenario.json", { ...single, ...catalogEvidence() });
  fixture.base.write(
    "scenarios/catalog/workflow-closeout/carrier.pack.json",
    fixture.base.pack(
      [
        fixture.base.packCase("passing", { teeth: teethFor("workflow-closeout/carrier--passing") }),
        fixture.base.packCase("failing", { teeth: teethFor("workflow-closeout/carrier--failing") }),
      ],
      { meta: { family: "workflow-closeout", carrier: "carrier", title: "Two cases", source: { kind: "incident", issues: ["pi-workflow-simulator#53"] }, reviewRef: { issue: "pi-workflow-simulator#53", comment: 9542 } } },
    ),
  );
  return fixture;
}

function teethFor(reference: string): Record<string, unknown> {
  return {
    controls: [
      { kind: "mutation", scenario: reference, report: "scenarios/catalog/workflow-closeout/teeth/mutation.json", failedChecks: ["verdict-is-pass"] },
    ],
  };
}

function buildFixtureIndex(fixture: V2Fixture): readonly CatalogIndexEntry[] {
  const built = buildCatalogIndex({ packageRoot: fixture.packageRoot, catalogRoot: fixture.catalogRoot });
  assert.equal(built.ok, true, JSON.stringify(built));
  if (!built.ok) return [];
  fixture.writeIndex(built.index.scenarios);
  return built.index.scenarios;
}

test("every index entry carries the case it selects", () => {
  const parsed = parseCatalogIndex(indexOf([entry()]), "/mnt/tmp/index.json");
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  if (parsed.ok) assert.equal(parsed.index.scenarios[0]?.case, "passing", "a pack entry names its carrier case");
  // A missing case is a required field, not an optional one.
  assert.ok(codesOf(indexOf([{ reference: "workflow-closeout/carrier", path: PACK_PATH, sha256: SHA }])).includes("missing-required"));
  // A single scenario's case is its own name; a different value is a contradiction.
  assert.ok(codesOf(indexOf([{ reference: "workflow-closeout/one", path: SINGLE_PATH, sha256: SHA, case: "other" }])).includes("invalid-value"));
  assert.deepEqual(codesOf(indexOf([{ reference: "workflow-closeout/one", path: SINGLE_PATH, sha256: SHA, case: "one" }])), []);
});

test("the builder publishes one entry per pack case, sharing path and digest", () => {
  const fixture = catalogFixture();
  try {
    const entries = buildFixtureIndex(fixture);
    const packEntries = entries.filter((candidate) => candidate.path === PACK_PATH);
    assert.deepEqual(packEntries.map((candidate) => candidate.case), ["failing", "passing"], "one entry per carrier case");
    assert.equal(new Set(packEntries.map((candidate) => candidate.sha256)).size, 1, "cases share the pack bytes' digest");
    assert.equal(new Set(packEntries.map((candidate) => candidate.reference)).size, 1, "cases share the pack reference");
    const singleEntry = entries.find((candidate) => candidate.path === SINGLE_PATH);
    assert.equal(singleEntry?.case, "single-case", "a single scenario's case is its meta.name");
  } finally {
    fixture.dispose();
  }
});

test("reference and path+case are both unique", () => {
  // Same pack, two different cases: legal.
  assert.deepEqual(codesOf(indexOf([entry({ case: "passing" }), entry({ case: "failing" })])), []);
  // The same (path, case) twice: a conflict.
  assert.ok(codesOf(indexOf([entry(), entry()])).includes("duplicate-selector"));
  // The same effective case reference claimed by two different files: a conflict.
  const clash = indexOf([
    { reference: "workflow-closeout/carrier", path: PACK_PATH, sha256: SHA, case: "passing" },
    { reference: "workflow-closeout/other", path: "scenarios/catalog/workflow-closeout/other.pack.json", sha256: "b".repeat(64), case: "passing" },
  ]);
  assert.deepEqual(codesOf(clash), [], "different references are different effective references");
  const selfClash = indexOf([
    { reference: "workflow-closeout/carrier", path: PACK_PATH, sha256: SHA, case: "passing" },
    { reference: "workflow-closeout/carrier", path: "scenarios/catalog/workflow-closeout/carrier-two.pack.json", sha256: "b".repeat(64), case: "passing" },
  ]);
  assert.ok(codesOf(selfClash).includes("duplicate-selector"), "one effective reference cannot come from two files");
});

test("a catalogId that embeds the case selects that case", () => {
  const fixture = catalogFixture();
  try {
    buildFixtureIndex(fixture);
    const resolved = resolveCatalogReference({ packageRoot: fixture.packageRoot, catalogId: "workflow-closeout/carrier--passing" });
    assert.equal(resolved.ok, true, JSON.stringify(resolved));
    if (!resolved.ok) return;
    assert.equal(resolved.resolved.caseName, "passing", "the embedded case is the selection");
    assert.equal(resolved.resolved.entry.path, PACK_PATH);
    assert.equal(resolved.resolved.entry.case, "passing");
  } finally {
    fixture.dispose();
  }
});

test("a catalogId already carrying a case refuses a second selection", () => {
  const fixture = catalogFixture();
  try {
    buildFixtureIndex(fixture);
    for (const caseName of ["passing", "failing"]) {
      const resolved = resolveJsonRequest({
        catalogId: "workflow-closeout/carrier--passing",
        caseName,
        packageRoot: fixture.packageRoot,
      });
      assert.equal(resolved.ok, false, caseName);
      if (resolved.ok) continue;
      // Typed at the seam: a *wrong call* carries A3's usage code, not a document issue.
      assert.ok("usage" in resolved, "expected a usage refusal, saw " + JSON.stringify(resolved));
      if (!("usage" in resolved)) continue;
      assert.equal(resolved.usage.code, "duplicate-case-selection");
    }
  } finally {
    fixture.dispose();
  }
});

test("a pack catalogId needs a case, and a single scenario refuses one", () => {
  const fixture = catalogFixture();
  try {
    buildFixtureIndex(fixture);
    const needsCase = resolveJsonRequest({ catalogId: "workflow-closeout/carrier", packageRoot: fixture.packageRoot });
    assert.equal(needsCase.ok, false);
    if (!needsCase.ok) assert.deepEqual("usage" in needsCase ? needsCase.usage.code : needsCase.issues.map((issue) => issue.code), "case-required");

    const singleWithCase = resolveJsonRequest({ catalogId: "workflow-closeout/single-case--extra", packageRoot: fixture.packageRoot });
    assert.equal(singleWithCase.ok, false);
    if (!singleWithCase.ok) assert.deepEqual("usage" in singleWithCase ? singleWithCase.usage.code : singleWithCase.issues.map((issue) => issue.code), "case-not-allowed");

    const ok = resolveJsonRequest({ catalogId: "workflow-closeout/carrier", caseName: "failing", packageRoot: fixture.packageRoot });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    if (ok.ok) assert.equal(ok.caseName, "failing");
  } finally {
    fixture.dispose();
  }
});

test("the entry's expected reference is the packCaseReference spelling, not a second one", () => {
  // #95 fix round 1: expectedReference is module-internal; the refusal it drives names
  // the expected spelling on the wire, so the same three claims are asserted there.
  // #95 fix round 2 (review N7): the parameter is the real entry type, so a caller
  // that hands over the wrong shape is a typecheck failure instead of a cast.
  const promisedBy = (target: CatalogIndexEntry, reference: string): string => {
    const verdict = verifyCatalogSnapshot(target, identityOf({ reference }));
    assert.equal(verdict.ok, false, "a mismatched reference must be refused");
    if (verdict.ok) assert.fail("unreachable");
    const hit = verdict.issues.map((issue) => issue.message).find((message) => message.includes("promises \""));
    if (hit === undefined) assert.fail(`the refusal must name the expected reference: ${JSON.stringify(verdict.issues)}`);
    return /promises "([^"]+)"/u.exec(hit)?.[1] ?? "";
  };
  const packEntry = entry({ case: "passing" });
  assert.equal(promisedBy(packEntry, "workflow-closeout/carrier--failing"), packCaseReference("workflow-closeout", "carrier", "passing"));
  assert.equal(promisedBy(packEntry, "workflow-closeout/carrier--failing"), "workflow-closeout/carrier--passing");
  const singleEntry = entry({ reference: "workflow-closeout/one", path: SINGLE_PATH, case: "one" });
  assert.equal(promisedBy(singleEntry, "workflow-closeout/other"), "workflow-closeout/one", "a single scenario keeps <family>/<name>");
});

test("the snapshot cross-check compares against the entry's own case", () => {
  const packEntry = entry({ case: "passing" });
  assert.deepEqual(verifyCatalogSnapshot(packEntry, identityOf()), { ok: true });
  const wrongCase = verifyCatalogSnapshot(packEntry, identityOf({ reference: "workflow-closeout/carrier--failing" }));
  assert.equal(wrongCase.ok, false, "an entry for one case never accepts another case");
  const singleEntry = entry({ reference: "workflow-closeout/one", path: SINGLE_PATH, case: "one" });
  assert.deepEqual(verifyCatalogSnapshot(singleEntry, identityOf({ reference: "workflow-closeout/one" })), { ok: true });
});
