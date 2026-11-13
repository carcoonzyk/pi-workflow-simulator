import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { clearScenarioSchemaCache, loadJsonScenario, resolveScenarioCwd, scenarioSchemaSha256 } from "../../../src/scenario/json/index.ts";
import { compileScenarioSchema } from "../../../src/scenario/json/schema.ts";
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

test("compiled schemas are cached by content sha and recomputed after a clear", () => {
  clearScenarioSchemaCache();
  try {
    const first = compileScenarioSchema("draft");
    const second = compileScenarioSchema("draft");
    assert.equal(first, second, "the same schema bytes must not be recompiled");

    const digest = scenarioSchemaSha256("draft");
    assert.match(digest, /^[0-9a-f]{64}$/);
    assert.equal(first.digest, digest);
    assert.notEqual(scenarioSchemaSha256("catalog"), digest, "the profile bytes are part of the cache key");

    assert.equal(first.validate(draftDocument()), true);
    assert.equal(first.validate({ ...draftDocument(), provenance: "x" }), false);

    clearScenarioSchemaCache();
    const third = compileScenarioSchema("draft");
    assert.notEqual(third, first, "a cleared cache must compile a fresh validator");
    assert.equal(third.digest, digest, "the content digest stays stable across recompiles");
  } finally {
    clearScenarioSchemaCache();
  }
});
