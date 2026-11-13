import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PACKAGE_ROOT } from "../../src/catalog/paths.ts";
import { resolveCatalogReference } from "../../src/catalog/resolve.ts";
import { compileScenarioCase } from "../../src/scenario/compile/index.ts";
import { ALL_LEGS, CATALOG_ROOT, LEGS, carrierDocument, carrierTarget, caseOf, packagePath, teethControlOf, witnessTarget, type MigrationLeg } from "./r14-r15-pack.ts";
import { PROVENANCE_DIRECTORY, RE_ANCHORED_LEGS, carrierProvenance, readProvenance } from "./r14-r15-pack-provenance.ts";
import { REPORT_MISSING_CASE, REPORT_MISSING_LEGS, publishedWitnessOf } from "./report-missing-legs.ts";

/**
 * R14/R15 pack contract guards (lane C1, pi-workflow-simulator#64).
 *
 * Four invariants the teeth and differential tests cannot express:
 *
 * - **no silent assertion loss**: dropping one check from a published case leaves a
 *   document that still compiles, so only the migration census can see it;
 * - **no silent re-anchor**: a carrier whose pinned digest differs from the digest it
 *   was authored against must record both digests as machine-readable provenance
 *   metadata, cite the evidence decision that allowed the re-anchor (contract #44
 *   section Q5) and repeat both digests in its source note;
 * - **provenance coverage**: every published carrier in the family is described by
 *   exactly one provenance document, so a new carrier cannot ship undated;
 * - **selector closure**: a case may not override the pack's target/args/context, a
 *   single scenario may not be given a case, a pack may not run without one;
 * - **catalog reachability**: every migrated case resolves through the published
 *   index exactly as a consumer would.
 */

function legOf(carrier: string, caseName: string): MigrationLeg {
  const found = LEGS.find((leg) => leg.carrier === carrier && leg.caseName === caseName);
  if (found === undefined) throw new Error("no leg " + carrier + "/" + caseName);
  return found;
}

test("dropping one assertion still compiles: the replay guard, not the schema, is what catches it", () => {
  // The retired census compared a carrier's checks with the *TypeScript* module's
  // checks. That left-hand side no longer exists (C5 deleted the modules), so the
  // guard that still has teeth is the behavioural one: a case whose behaviour needs a
  // check that is gone can no longer land on the verdict it declares. What this test
  // pins is the reason the behavioural guard is needed at all - the schema cannot see
  // a removed assertion, so "it still compiles" is never evidence of coverage.
  const leg = legOf("wayfinder-a552", "clean-pass");
  const document = carrierDocument(leg);
  const stripped = structuredClone(document);
  const strippedCase = (stripped["cases"] as Record<string, unknown>[]).find((entry) => entry["name"] === leg.caseName) as Record<string, unknown>;
  const checks = strippedCase["checks"] as { name: string }[];
  assert.ok(checks.length > 1, "fixture precondition: the case declares several checks");
  checks.splice(0, 1);

  const root = mkdtempSync(join("/mnt/tmp", "pws-c5-teeth-strip-"));
  try {
    const dir = join(root, "scenarios/catalog/workflow-verdict-routing");
    mkdirSync(dir, { recursive: true });
    // The stripped pack keeps its pinned target, so the temp package must hold the
    // same frozen asset bytes (W9/oracle ruling: the pointer is package-relative).
    const pinned = carrierTarget(leg);
    const targetCopy = join(root, ...pinned.path.split("/"));
    mkdirSync(dirname(targetCopy), { recursive: true });
    copyFileSync(packagePath(pinned.path), targetCopy);
    const path = join(dir, "stripped.pack.json");
    writeFileSync(path, JSON.stringify(stripped, null, 2) + "\n");
    const compiled = compileScenarioCase({ path, case: leg.caseName });
    assert.equal(compiled.status, "compiled", "a removed assertion must not make the pack invalid: " + JSON.stringify(compiled));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** The source block of a carrier: inside `meta` for a pack, at the root for a single scenario. */
function sourceOf(leg: MigrationLeg): Record<string, unknown> | undefined {
  const document = carrierDocument(leg);
  return (leg.isPack ? (document["meta"] as Record<string, unknown>)["source"] : document["source"]) as Record<string, unknown> | undefined;
}

test("a carrier may not re-anchor its target without recording the decision", (t) => {
  const reAnchored: string[] = [];
  for (const leg of LEGS) {
    // The authoring digest comes from the carrier's metadata, and that read is itself
    // cross-checked: the table's `authoredAt` expectation, the frozen authoring bytes
    // (or the legacy module, or the pinned asset) and the carrier's target binding all
    // have to agree before the re-anchor count below means anything.
    const provenance = carrierProvenance(leg);
    const pinned = carrierTarget(leg).sha256;
    // Both digests are printed for every leg, not only for the re-anchored ones: a
    // silent re-anchor is only visible when authoring and pinned are shown together.
    t.diagnostic(
      leg.carrier + "--" + leg.caseName + " authoring=" + provenance.authoring.sha256 + " pinned=" + pinned + " recordedBy=" + provenance.authoring.recordedBy,
    );
    if (provenance.authoring.sha256 === pinned) continue;
    reAnchored.push(leg.carrier + "--" + leg.caseName);
    assert.match(provenance.decision.issue, /^pi-workflow-simulator#[1-9][0-9]*$/u, leg.caseName + ": the re-anchor must cite the evidence decision that allowed it");
    assert.ok(provenance.decision.comment >= 1, leg.caseName + ": the decision must name the comment that carries the resolution");
    const note = sourceOf(leg)?.["note"];
    assert.equal(typeof note === "string" && note.length > 0, true, leg.caseName + ": the carrier re-anchored without recording it in its source note");
    assert.match(note as string, new RegExp(provenance.authoring.sha256, "u"), leg.caseName + ": the note must name the authoring-time digest " + provenance.authoring.sha256);
    assert.ok((note as string).includes(pinned), leg.caseName + ": the note must name the digest it pinned instead (" + pinned + ")");
    assert.match(note as string, /pi-workflow-simulator#[1-9][0-9]*/u, leg.caseName + ": the re-anchor must cite the evidence decision that allowed it");
  }
  const expected = LEGS.filter((leg) => leg.authoredAt !== "pinned")
    .map((leg) => leg.carrier + "--" + leg.caseName)
    .sort();
  assert.deepEqual(reAnchored.sort(), expected, "the re-anchored population must be exactly the legs the table records as re-anchored");
  assert.equal(
    reAnchored.length,
    RE_ANCHORED_LEGS,
    "re-anchored legs = 12 carried R14 legs (6dd0d016->7cde1786) + 13 R15 legs (6d1af38f->be697301); a smaller count means the guard stopped reading authoring digests",
  );
});

test("every published carrier is described by exactly one provenance document", () => {
  const published = readdirSync(CATALOG_ROOT).filter((name) => name.endsWith(".scenario.json") || name.endsWith(".pack.json"));
  assert.ok(published.length > 0, "the family must publish carrier documents");
  const described = new Map<string, string>();
  for (const file of readdirSync(PROVENANCE_DIRECTORY).filter((name) => name.endsWith(".json"))) {
    const provenance = readProvenance(file.slice(0, -".json".length));
    for (const document of provenance.documents) {
      assert.equal(described.has(document), false, document + " is described by two provenance documents");
      described.set(document, provenance.carrier);
    }
  }
  const missing = published.filter((name) => !described.has("scenarios/catalog/workflow-verdict-routing/" + name)).sort();
  assert.deepEqual(missing, [], "these carriers publish no provenance metadata");
  const orphans = [...described.keys()].filter((document) => !published.some((name) => document === "scenarios/catalog/workflow-verdict-routing/" + name)).sort();
  assert.deepEqual(orphans, [], "provenance metadata names documents that are not published carriers");
});

test("every carrier's review pointer names the provenance decision", () => {
  for (const leg of LEGS) {
    const provenance = carrierProvenance(leg);
    const meta = carrierDocument(leg)["meta"] as Record<string, unknown>;
    const evidence = leg.isPack ? meta : (carrierDocument(leg) as Record<string, unknown>);
    const review = evidence["reviewRef"] as Record<string, unknown> | undefined;
    // Contract #38 section 5: reviewRef is an evidence pointer, not a self-attestation.
    // Binding it to the decision the provenance metadata cites keeps the two pointers
    // from drifting apart (a carrier cannot cite one decision for its anchor and a
    // construction comment for its review).
    assert.equal(review?.["issue"], provenance.decision.issue, leg.caseName + ": reviewRef.issue must be the decision that governs this carrier");
    assert.equal(review?.["comment"], provenance.decision.comment, leg.caseName + ": reviewRef.comment must be the decision comment the provenance metadata cites");
  }
});

test("every witness inherits the evidence pointer of the carrier that names it", () => {
  // The `report-missing` legs have no migration row, so this invariant is asserted here
  // for every carrier that publishes the refusal - the a552 one shipped in #66 without
  // it, and #74 added the second carrier.
  for (const leg of REPORT_MISSING_LEGS) {
    const pack = JSON.parse(readFileSync(packagePath(leg.document), "utf8")) as {
      readonly meta: { readonly reviewRef?: Record<string, unknown> };
    };
    const { witness } = publishedWitnessOf(leg);
    assert.deepEqual(witness.reviewRef, pack.meta.reviewRef, leg.carrier + ": the report-missing witness must cite the carrier's decision pointer");
  }
  for (const leg of LEGS) {
    const provenance = carrierProvenance(leg);
    const target = witnessTarget(leg);
    const witness = JSON.parse(readFileSync(target.path, "utf8")) as { readonly reviewRef?: Record<string, unknown> };
    // A witness is the carrier's own evidence artifact, not an independent voice: it
    // must cite the same decision, so a re-anchor cannot leave a witness pointing at
    // a construction comment while its carrier points at the decision (C1-BRIEF N2).
    assert.equal(witness.reviewRef?.["issue"], provenance.decision.issue, leg.caseName + ": the witness cites a different decision issue than its carrier");
    assert.equal(witness.reviewRef?.["comment"], provenance.decision.comment, leg.caseName + ": the witness cites a different decision comment than its carrier");
  }
});

test("a case may not override the pack's target, args or context", () => {
  const leg = legOf("wayfinder-a552", "clean-pass");
  const root = mkdtempSync(join("/mnt/tmp", "pws-c1-teeth-override-"));
  try {
    const dir = join(root, "scenarios/catalog/workflow-verdict-routing");
    mkdirSync(dir, { recursive: true });
    const overrides: Record<string, unknown> = {
      target: { path: "/mnt/tmp/other-target.js", sha256: "0".repeat(64) },
      args: { runTag: "a-different-dispatch" },
      context: { cwd: "/mnt/tmp/other-cwd" },
    };
    for (const [field, value] of Object.entries(overrides)) {
      const document = structuredClone(carrierDocument(leg));
      const target = (document["cases"] as Record<string, unknown>[]).find((entry) => entry["name"] === leg.caseName) as Record<string, unknown>;
      target[field] = value;
      const path = join(dir, "override-" + field + ".pack.json");
      writeFileSync(path, JSON.stringify(document, null, 2) + "\n");
      const outcome = compileScenarioCase({ path, case: leg.caseName });
      assert.equal(outcome.status, "invalid", "a case overriding " + field + " must be refused");
      const issues = outcome.status === "invalid" ? outcome.issues : [];
      assert.deepEqual(
        issues.map((issue) => [issue.code, issue.pointer]),
        [["unknown-field", "/cases/0/" + field]],
        "the refusal must name the offending case field, got " + JSON.stringify(issues),
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("selector closure: a pack needs a case, a single scenario refuses one", () => {
  const pack = legOf("wayfinder-a552", "clean-pass");
  const single = legOf("wayfinder-a554", "wayfinder-a554");

  const withoutCase = compileScenarioCase({ path: pack.docPath });
  assert.equal(withoutCase.status, "usage-error");
  assert.equal(withoutCase.status === "usage-error" ? withoutCase.usage.code : "", "case-required");

  const withCase = compileScenarioCase({ path: single.docPath, case: "clean-pass" });
  assert.equal(withCase.status, "usage-error");
  assert.equal(withCase.status === "usage-error" ? withCase.usage.code : "", "case-not-allowed");

  const unknownCase = compileScenarioCase({ path: pack.docPath, case: "not-a-case" });
  assert.equal(unknownCase.status, "usage-error", "an unknown case name must be refused, not guessed");
  assert.equal(unknownCase.status === "usage-error" ? unknownCase.usage.code : "", "unknown-case");
});

test("every migrated case is reachable through the published catalog index", () => {
  // Domain = every published case of this family, the two late R15 legs (#75) included:
  // a case that does not resolve is a case no consumer can run.
  for (const leg of ALL_LEGS) {
    const catalogId = "workflow-verdict-routing/" + leg.carrier + (leg.isPack ? "--" + leg.caseName : "");
    const resolved = resolveCatalogReference({ packageRoot: PACKAGE_ROOT, catalogId });
    assert.equal(resolved.ok, true, catalogId + " does not resolve: " + JSON.stringify(resolved));
    if (!resolved.ok) continue;
    assert.equal(resolved.resolved.path, leg.docPath, catalogId + " resolved to a different document");
    assert.equal(resolved.resolved.caseName, leg.isPack ? leg.caseName : null, catalogId + " resolved to a different case");
  }
});

test("every published pack reconciles its cases against the census, in both directions", () => {
  // Two-way reconciliation of the census list against the documents, walked from the
  // tree so the domain is every pack the family publishes: a case that ships without an
  // entry is a case no teeth guard reruns, and a stale entry names a case that no longer
  // exists. The census is the union of the R14/R15 migration legs (`ALL_LEGS`) and the
  // `report-missing` legs (#66 a552, #74 delivery). Those are **not**
  // migration legs - they were authored directly in JSON and have no TypeScript
  // counterpart - so they live in their own table instead of inflating the migration
  // census, and either half missing from this union reds by name.
  const packs = readdirSync(CATALOG_ROOT).filter((name) => name.endsWith(".pack.json")).sort();
  assert.ok(packs.length >= 2, "the family publishes at least two packs; a census over an empty domain would pass vacuously");
  for (const pack of packs) {
    const document = JSON.parse(readFileSync(join(CATALOG_ROOT, pack), "utf8")) as {
      readonly meta: { readonly carrier: string };
      readonly cases?: readonly { readonly name: string }[];
    };
    const carrier = document.meta.carrier;
    const published = (document.cases ?? []).map((entry) => entry.name).sort();
    const censused = [
      ...ALL_LEGS.filter((entry) => entry.carrier === carrier).map((entry) => entry.caseName),
      ...REPORT_MISSING_LEGS.filter((entry) => entry.carrier === carrier).map(() => REPORT_MISSING_CASE),
    ].sort();
    assert.ok(published.length > 0, carrier + ": a pack with no cases cannot be censused");
    assert.deepEqual(censused, published, carrier + ": the census list and the published cases must be the same set");
  }
});

test("every published case names a teeth control with a non-empty declared failure set", () => {
  for (const leg of ALL_LEGS) {
    const control = teethControlOf(leg);
    assert.notEqual(control.failedChecks.length, 0, leg.caseName + ": a control that declares no failure cannot prove one");
    assert.equal(new Set(control.failedChecks).size, control.failedChecks.length, leg.caseName + ": a failing check may be named once");
    assert.equal(control.kind === "mutation" || control.kind === "defect-reproduction", true, leg.caseName + ": unknown teeth kind " + control.kind);
  }
  assert.equal(caseOf(legOf("wayfinder-a552", "clean-pass"))["teeth"] !== undefined, true);
});
