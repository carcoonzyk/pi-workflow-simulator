import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { loadJsonScenario, resolveScenarioCwd } from "../../../src/scenario/json/index.ts";
import { CANDIDATE_RELATIVE, CATALOG_RELATIVE, DRAFT_RELATIVE, catalogDocument, draftDocument, json, makeJsonScenarioFixture } from "./fixtures.ts";

/**
 * Validation profile, scenario identity and cwd precedence (lane A1,
 * pi-workflow-simulator#51; contract #38 sections 4-5, identity #42 sections 1-5).
 *
 * The profile is never self-reported: it is derived from the realpath, and
 * candidates share the catalog profile. The identity is the five-tuple
 * {path, contractVersion, sha256, sourceKind, reference}; the reference comes
 * from validated meta, never from the file name.
 */
test("drafts, candidates and catalog bytes resolve to the documented source kinds", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const draft = fixture.write(DRAFT_RELATIVE, json(draftDocument()));
    const candidate = fixture.write(CANDIDATE_RELATIVE, json(catalogDocument()));
    const catalog = fixture.write(CATALOG_RELATIVE, json(catalogDocument()));

    const draftResult = loadJsonScenario({ path: draft });
    const candidateResult = loadJsonScenario({ path: candidate });
    const catalogResult = loadJsonScenario({ path: catalog });
    assert.equal(draftResult.ok, true, draftResult.ok ? "" : JSON.stringify(draftResult.issues));
    assert.equal(candidateResult.ok, true, candidateResult.ok ? "" : JSON.stringify(candidateResult.issues));
    assert.equal(catalogResult.ok, true, catalogResult.ok ? "" : JSON.stringify(catalogResult.issues));
    if (!draftResult.ok || !candidateResult.ok || !catalogResult.ok) return;

    assert.equal(draftResult.scenario.identity.sourceKind, "draft");
    assert.equal(candidateResult.scenario.identity.sourceKind, "catalog", "candidates use the catalog profile and sourceKind");
    assert.equal(catalogResult.scenario.identity.sourceKind, "catalog");
    assert.equal(candidateResult.scenario.identity.sha256, catalogResult.scenario.identity.sha256, "promotion moves bytes, so the sha is unchanged");
    assert.equal(candidateResult.scenario.identity.reference, catalogResult.scenario.identity.reference);
  } finally {
    fixture.dispose();
  }
});

test("the profile follows the realpath, so a drafts symlink cannot relabel catalog bytes", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const catalog = fixture.write(CATALOG_RELATIVE, json(catalogDocument()));
    const link = fixture.link(realpathSync(catalog), "scenarios/drafts/incident/run-2/linked.scenario.json");
    const result = loadJsonScenario({ path: link });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.issues));
    if (!result.ok) return;
    assert.equal(result.scenario.identity.path, realpathSync(catalog), "identity path is the realpath");
    assert.equal(result.scenario.identity.sourceKind, "catalog", "sourceKind is derived from the resolved location");
  } finally {
    fixture.dispose();
  }
});

test("a file outside a profile root is refused instead of guessing", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const path = fixture.write("scenarios/incident/run-1/stray.scenario.json", json(draftDocument()));
    const result = loadJsonScenario({ path });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.issues[0]?.code, "unknown-profile");
    assert.equal(result.issues[0]?.kind, "semantic");
  } finally {
    fixture.dispose();
  }
});

test("the reference comes from validated meta, not from the file name", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const path = fixture.write("scenarios/drafts/incident/run-1/unrelated-file-name.scenario.json", json(draftDocument()));
    const result = loadJsonScenario({ path });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.issues));
    if (!result.ok) return;
    assert.equal(result.scenario.identity.reference, "workflow-closeout/lost-verdict");
    assert.equal(result.scenario.identity.reference.includes("unrelated-file-name"), false);
  } finally {
    fixture.dispose();
  }
});

test("cwd precedence is caller, then scenario context, then a named refusal", () => {
  const document = draftDocument({ context: { cwd: "/mnt/tmp/scenario-dir" } });

  const caller = resolveScenarioCwd({ callerCwd: "/mnt/tmp/caller-dir", document });
  assert.equal(caller.ok, true);
  if (caller.ok) {
    assert.equal(caller.cwd, "/mnt/tmp/caller-dir");
    assert.equal(caller.source, "caller");
  }

  const scenario = resolveScenarioCwd({ document });
  assert.equal(scenario.ok, true);
  if (scenario.ok) {
    assert.equal(scenario.cwd, "/mnt/tmp/scenario-dir");
    assert.equal(scenario.source, "scenario");
  }

  const relativeCaller = resolveScenarioCwd({ callerCwd: "relative/dir", document });
  assert.equal(relativeCaller.ok, false);
  if (!relativeCaller.ok) assert.equal(relativeCaller.issues[0]?.code, "cwd-not-absolute");

  const none = resolveScenarioCwd({ document: draftDocument() });
  assert.equal(none.ok, false);
  if (!none.ok) {
    assert.equal(none.issues[0]?.code, "cwd-unresolvable");
    assert.equal(none.issues[0]?.kind, "semantic");
  }
});

test("the profile's own bytes decide what a document may say, and the answer is stable", () => {
  // pi-workflow-simulator#95: the schema compiler is internal to the loader, so the claims
  // are measured where a caller can see them - the same bytes always produce the same
  // identity, a draft document loads, and the same document carrying a field the profile
  // does not allow is refused with a located schema issue rather than silently widened.
  const fixture = makeJsonScenarioFixture("pws-profile-schema-");
  try {
    const draftPath = fixture.write(DRAFT_RELATIVE, json(draftDocument()));

    const first = loadJsonScenario({ path: draftPath });
    const second = loadJsonScenario({ path: draftPath });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(second.ok, true, JSON.stringify(second));
    if (!first.ok || !second.ok) return;
    assert.deepEqual(first.scenario.identity, second.scenario.identity, "the same bytes must decide the same identity");
    assert.match(first.scenario.identity.sha256, /^[0-9a-f]{64}$/u);

    // The profile's rule, not a permissive parse: a field outside the document contract is
    // refused (the old direct-validate assertion, observed now as the located refusal a
    // caller actually receives).
    const withProvenance = fixture.write(DRAFT_RELATIVE, json({ ...draftDocument(), provenance: "x" }));
    const refused = loadJsonScenario({ path: withProvenance });
    assert.equal(refused.ok, false, "a field the profile does not declare must be refused");
    if (refused.ok) return;
    assert.equal(refused.issues[0]?.kind, "schema", JSON.stringify(refused.issues));
    assert.equal(refused.issues[0]?.code, "unknown-field", JSON.stringify(refused.issues));
    assert.equal(refused.issues[0]?.pointer, "/provenance", JSON.stringify(refused.issues));

    // A catalog document still loads from its own root: the profile comes from the path and
    // the same validator answers for it.
    const catalogPath = fixture.write(CATALOG_RELATIVE, json(catalogDocument()));
    const catalog = loadJsonScenario({ path: catalogPath });
    assert.equal(catalog.ok, true, JSON.stringify(catalog));
    if (catalog.ok) assert.equal(catalog.scenario.identity.sourceKind, "catalog");
  } finally {
    fixture.dispose();
  }
});

test("the two profiles are two addresses: a draft-only document is not a catalog document", () => {
  // pi-workflow-simulator#95 review B1 (profile-cache-coverage-gap). The compiled validator
  // is cached across calls, so the *content* of both schema files has to be part of the cache
  // address. The discriminating document is the one the two profiles disagree about: the
  // catalog profile requires `source`, `teeth` and `reviewRef` and narrows `target.path` to
  // `scenarios/catalog/**`, while the draft profile requires none of that.
  //
  // Both halves are asserted in one case, in one process, draft first: if the cache ever
  // collapses the two profiles into one slot, then either the draft-only document is refused
  // where it must be accepted, or it is accepted where it must be refused - whichever profile
  // happened to compile first. A single-direction assertion would depend on test order.
  const fixture = makeJsonScenarioFixture("pws-profile-cache-");
  try {
    const bytes = json(draftDocument());

    const asDraft = loadJsonScenario({ path: fixture.write(DRAFT_RELATIVE, bytes) });
    assert.equal(
      asDraft.ok,
      true,
      "the draft profile accepts a document that carries none of the catalog evidence fields: " + JSON.stringify(asDraft),
    );

    const asCatalog = loadJsonScenario({ path: fixture.write(CATALOG_RELATIVE, bytes) });
    assert.equal(
      asCatalog.ok,
      false,
      "the catalog profile must refuse the very document the draft profile just accepted: the profile bytes are part of the validator's address",
    );
    if (asCatalog.ok) return;
    assert.equal(asCatalog.issues[0]?.kind, "schema", JSON.stringify(asCatalog.issues));
    assert.deepEqual(
      asCatalog.issues
        .filter((issue) => issue.code === "missing-required")
        .map((issue) => issue.pointer)
        .sort(),
      ["/reviewRef", "/source", "/teeth"],
      "the catalog profile's own required fields are what refuse it: " + JSON.stringify(asCatalog.issues),
    );
    assert.ok(
      asCatalog.issues.some((issue) => issue.code === "invalid-value" && issue.pointer === "/target/path"),
      "and the catalog-only asset grammar refuses the draft target path: " + JSON.stringify(asCatalog.issues),
    );
  } finally {
    fixture.dispose();
  }
});
