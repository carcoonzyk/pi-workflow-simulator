/**
 * The incident ledger gate (C1, pi-workflow-simulator#24).
 *
 * Six things are machine-checked, because six things can be true in prose while
 * being false in the repository:
 *
 * 1. **coverage** - every leg names a **published catalog document** (and every one
 *    of those documents exists and compiles for the case the leg selects). Since
 *    #63 the legs live in `scenarios/catalog/`, so the census is over the documents
 *    the ledger actually names, cross-checked against the tree on disk;
 * 2. **bytes** - each declared SHA-256 equals the file on disk, equals the digest the
 *    scenario module itself pins, and (for a fixture target) is the digest quoted in
 *    that fixture's `SOURCE.md`;
 * 3. **declarations** - each leg's declared verdict / failed checks equal the
 *    scenario module's own `expect`;
 * 4. **reports** - the `report.json` at the ledger's path exists and agrees with the
 *    declaration (verdict, the exact red checks, digest, scenario path, exit code,
 *    and every control step naming a target). `artifacts/runs/` is gitignored, so a
 *    missing report is **regenerated here** and then verified; if regeneration is
 *    impossible the case fails with the command that fixes it. It never skips;
 * 5. **pages** - `docs/incidents/*.md` are exactly what the ledger renders, so prose
 *    cannot drift from data;
 * 6. **census** - the ledger and the two authored tables it is built from (the R1-R8
 *    migration map and the R9-R13 carrier table) carry the same legs on both keys:
 *    `id` (no repeats, and the id the table keys the leg by) and `(document, case)`
 *    (pi-workflow-simulator#73). The reverse direction is what the document *path*
 *    census could not see: a repeated id, a dropped pack case and a leg repointed at
 *    another case of the same document all leave the path set equal.
 *
 * The declared evidence is never derived from a report: a report that disagrees
 * fails this test instead of silently becoming the new baseline.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import {
  ALL_LEGS,
  INCIDENTS,
  REPO_ROOT,
  evidenceRunId,
  relativeReportPath,
} from "../../docs/incidents/ledger.ts";
import {
  DOCS_DIR,
  REGENERATE_HINT,
  ensureEvidence,
  renderDocs,
} from "../../docs/incidents/regenerate.ts";
import { MIGRATED_LEGS } from "../../docs/incidents/entries/migrated.ts";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import { LEG_ROWS } from "../scenario/r9-r13-pack.ts";
import { censusLegs, selectionOf, type CensusLeg, type LegCensus } from "./leg-census.ts";
import { definitionOf } from "./scenario-modules.ts";

/** The one directory a leg's scenario may live in after the #63 migration. */
const CATALOG_PREFIX = "scenarios/catalog/";

/** Every `SOURCE.md` that documents a frozen target byte-set (moved here by #63). */
function sourceDocs(): string[] {
  return readdirSync(join(REPO_ROOT, "test", "fixtures"))
    .filter((name) => name.endsWith("-SOURCE.md"))
    .sort()
    .map((name) => "test/fixtures/" + name);
}

/** The `SOURCE.md` documents that quote one digest. */
function sourceDocsQuoting(digest: string): string[] {
  return sourceDocs().filter((doc) => readFileSync(join(REPO_ROOT, doc), "utf8").includes(digest));
}

/** `projectPath#number`, the OneDev reference format the corpus uses. */
const TICKET_REF = /^[a-z][a-z0-9-]*#[1-9][0-9]*$/u;

test("every leg names a published catalog document that exists and compiles", () => {
  const seen = new Set<string>();
  for (const leg of ALL_LEGS) {
    // The guard the ledger has always had: the scenario an entry names must exist.
    assert.equal(leg.scenarioPath.startsWith(CATALOG_PREFIX), true, leg.id + ": a leg must name a catalog document, got " + leg.scenarioPath);
    assert.ok(existsSync(join(REPO_ROOT, leg.scenarioPath)), leg.id + ": the named scenario does not exist at " + leg.scenarioPath);
    assert.equal(leg.targetPath.includes("\\"), false, leg.id + ": target paths are POSIX");
    assert.equal(leg.targetPath.startsWith("/"), false, leg.id + ": target paths are repo-relative");
    // One leg = one (document, case): two legs may share a pack, never a selection.
    const selection = leg.scenarioPath + "#" + (leg.caseName ?? "");
    assert.equal(seen.has(selection), false, "two legs select the same case: " + selection);
    seen.add(selection);
    // ...and the product must still compile that selection for the leg.
    assert.doesNotThrow(() => definitionOf(leg), leg.id + ": the compiler refuses " + selection);
  }
  assert.deepEqual(INCIDENTS.map((incident) => incident.id), ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"], "every batch incident, in corpus order");
});

test("every declared digest equals the bytes on disk, the carrier and the SOURCE.md", () => {
  const quoting = new Set<string>();
  for (const leg of ALL_LEGS) {
    const target = join(REPO_ROOT, leg.targetPath);
    assert.ok(existsSync(target), leg.id + ": target is not on disk at " + leg.targetPath);
    assert.equal(sha256Bytes(readFileSync(target)), leg.targetSha256, leg.id + ": declared digest is not the bytes on disk");

    const definition = definitionOf(leg);
    assert.equal(definition.target.sha256, leg.targetSha256, leg.id + ": the carrier pins a different digest");
    // The carrier resolves its own package-relative target; that file must be the
    // same bytes (the digest is the identity - one byte-set may legitimately be
    // frozen in more than one family) and it must live inside the carrier's own
    // family directory, not in some other family's assets.
    assert.ok(existsSync(definition.target.path), leg.id + ": the carrier's target resolves to nothing at " + definition.target.path);
    assert.equal(sha256Bytes(readFileSync(definition.target.path)), leg.targetSha256, leg.id + ": the carrier's resolved target is not the declared bytes");
    assert.equal(
      definition.target.path.startsWith(join(REPO_ROOT, dirname(leg.scenarioPath)) + sep),
      true,
      leg.id + ": the carrier's target must be a published asset of its own family, got " + definition.target.path,
    );

    // The R1-R4/R7/R8 byte-sets are documented in a SOURCE.md; R5/R6's targets were
    // never described by one, so "no document quotes it" is legal for them and the
    // union assertion below is what proves the cross-check did not silently vanish.
    for (const doc of sourceDocsQuoting(leg.targetSha256)) quoting.add(doc);
  }
  assert.deepEqual(
    [...quoting].sort(),
    [
      "test/fixtures/parallel-chains-SOURCE.md",
      "test/fixtures/pipeline-lines-SOURCE.md".replace("pipeline-lines", "pipeline-lanes"),
      "test/fixtures/truncation-SOURCE.md",
      "test/fixtures/wave-gate-SOURCE.md",
    ],
    "the SOURCE.md cross-check must cover every documented frozen fixture, not a single one",
  );
});

test("every declared verdict and failed check is the carrier's own expectation", () => {
  for (const leg of ALL_LEGS) {
    const definition = definitionOf(leg);
    assert.equal(leg.verdict, definition.expect.verdict, leg.id + ": declared verdict is not the scenario's expectation");
    // A mechanism may be decomposed into "<name>" plus "<name>/<aspect>" inside the
    // carrier; the ledger keeps the mechanism name, so the comparison is on the base.
    const carrierFailed = [...new Set((definition.expect.failedChecks ?? []).map((name) => name.split("/")[0] as string))].sort();
    assert.deepEqual([...leg.failedChecks].sort(), carrierFailed, leg.id + ": declared red checks are not the scenario's expectation");
    if (leg.verdict === "PASS") {
      assert.deepEqual([...leg.failedChecks], [], leg.id + ": a green leg declares no failed check");
    } else {
      assert.equal(leg.failedChecks.length, 1, leg.id + ": a red leg names exactly the one check that reds");
    }
  }
});

test("every incident names a well-formed source ticket and states its boundary", () => {
  for (const incident of INCIDENTS) {
    assert.match(incident.sourceIssue, TICKET_REF, incident.id + ": source ticket must be projectPath#number");
    assert.ok(incident.sourceIssueTitle.trim().length >= 10, incident.id + ": the source ticket needs its title for a human cross-check");
    assert.equal(incident.relatedIssues.includes(incident.sourceIssue), false, incident.id + ": the source ticket is not also an extra reference");
    for (const related of incident.relatedIssues) assert.match(related, TICKET_REF, incident.id + ": malformed related ticket " + related);
    assert.ok(incident.incident.trim().length >= 40, incident.id + ": the incident statement is too short to be evidence");
    assert.ok(incident.boundary.trim().length >= 40, incident.id + ": the evidence boundary must be stated");
    assert.ok(incident.title.trim().length > 0, incident.id + ": the incident needs a title");
  }
  assert.equal(new Set(INCIDENTS.map((incident) => incident.sourceIssue)).size, INCIDENTS.length, "each incident is anchored to its own source ticket");
});

test("every leg's report exists (or is regenerated here) and agrees with its declaration", async (t) => {
  const regenerated: string[] = [];
  for (const leg of ALL_LEGS) {
    const evidence = await ensureEvidence(leg);
    if (evidence.regenerated) regenerated.push(leg.id);
    t.diagnostic(leg.id + " -> " + relativeReportPath(leg) + " (" + evidence.report.verdict + " / exit " + String(leg.exitCode) + ")");
  }
  t.diagnostic(
    regenerated.length === 0
      ? "all " + String(ALL_LEGS.length) + " reports were already on disk"
      : "regenerated " + String(regenerated.length) + ": " + regenerated.join(", "),
  );
});

test("report paths are the production layout's, pinned, and inside the gitignored artifacts tree", () => {
  for (const leg of ALL_LEGS) {
    const rel = relativeReportPath(leg);
    assert.ok(rel.startsWith("artifacts/runs/"), leg.id + ": reports live under artifacts/runs, got " + rel);
    assert.equal(rel.includes("\\"), false, leg.id + ": report paths are POSIX");
    assert.equal(evidenceRunId(leg), "evidence-" + leg.id, leg.id + ": the run id is pinned to the leg id");
    assert.ok(rel.includes("/" + leg.targetSha256 + "/" + evidenceRunId(leg) + "/report.json"), leg.id + ": the path must carry the target digest and the pinned run id");
  }
});

test("the committed pages are exactly the ledger's rendering", () => {
  const docs = renderDocs();
  for (const doc of docs) {
    const rel = relative(REPO_ROOT, doc.path);
    assert.ok(existsSync(doc.path), "missing page " + rel + "; re-run " + REGENERATE_HINT);
    assert.equal(readFileSync(doc.path, "utf8"), doc.content, "page " + rel + " drifted from the ledger; re-run " + REGENERATE_HINT);
  }
  const committed = readdirSync(DOCS_DIR)
    .filter((name) => name.endsWith(".md"))
    .sort();
  assert.deepEqual(committed, docs.map((doc) => basename(doc.path)).sort(), "a stale or orphaned page is still committed under docs/incidents");
});

/** The ledger reduced to the census keys: the id it carries and the selection it names. */
function ledgerCensusRows(): CensusLeg[] {
  return ALL_LEGS.map((leg) => ({ id: leg.id, document: leg.scenarioPath, caseName: leg.caseName ?? null }));
}

/**
 * The two authored tables the ledger is built from, reduced to the same keys: the R1-R8
 * migration map (whose key stem *is* the leg id, so the id half is compared there) and
 * the R9-R13 carrier table (a selection with no id: its `carrier` is not the ledger id).
 * Nothing is re-typed here - both halves are read from the tables themselves.
 */
function tableCensusRows(): CensusLeg[] {
  return [
    ...Object.entries(MIGRATED_LEGS).map(([legacyPath, row]) => ({
      id: basename(legacyPath, ".ts"),
      document: row.document,
      caseName: row.caseName,
    })),
    ...LEG_ROWS.map((row) => ({ id: null, document: row.document, caseName: row.caseName })),
  ];
}

/** Sorted document paths of one side: exactly what the path-set census compared, and no more. */
function documentsOf(legs: readonly CensusLeg[]): readonly string[] {
  return [...new Set(legs.map((leg) => leg.document))].sort();
}

/** Every array a settled census must return empty, so a control can pin its starting point. */
function gapsOf(census: LegCensus): readonly unknown[] {
  return [census.duplicateIds, census.duplicateSelections, census.missing, census.orphans, census.mismatchedIds];
}

test("the ledger and the two authored tables cover the same legs, by id and by selection", (t) => {
  const census = censusLegs(ledgerCensusRows(), tableCensusRows());
  t.diagnostic(
    "ledger " + String(census.selections.ledger) + " legs, tables " + String(census.selections.table) +
      " rows, " + String(census.idChecked) + " ids compared",
  );
  assert.deepEqual(census.duplicateIds, [], "an id is carried twice: " + JSON.stringify(census.duplicateIds));
  assert.deepEqual(census.duplicateSelections, [], "a selection is claimed twice: " + JSON.stringify(census.duplicateSelections));
  assert.deepEqual(census.missing, [], "the tables claim selections no ledger leg covers: " + census.missing.join(", "));
  assert.deepEqual(census.orphans, [], "the ledger carries legs no authored table claims: " + census.orphans.join(", "));
  assert.deepEqual(census.mismatchedIds, [], "a leg's id is not the id its table keys it by: " + JSON.stringify(census.mismatchedIds));
  assert.equal(
    census.idChecked,
    Object.keys(MIGRATED_LEGS).length,
    "every migration-map row must join a ledger leg, or the id half of the census compares nothing",
  );
});

test("positive control: a repeated id, a fabricated leg and a renamed table row are each named", () => {
  const ledger = ledgerCensusRows();
  const table = tableCensusRows();
  const settled = censusLegs(ledger, table);
  assert.deepEqual(gapsOf(settled), [[], [], [], [], []], "the control proves nothing unless the tree it starts from is settled");

  // (a) An id another leg already carries, with every selection left unique: only the id
  // key can see this, and it must name the repeated id *and* the leg it was taken from.
  const repeated = ledger.map((leg, index) => (index === 1 ? { ...leg, id: ledger[0]!.id } : leg));
  const byId = censusLegs(repeated, table);
  assert.deepEqual(byId.duplicateIds, [{ side: "ledger", key: ledger[0]!.id, count: 2 }], "a repeated id must be named with the side that repeated it");
  assert.deepEqual(byId.duplicateSelections, [], "the control must not also repeat a selection, or the id half is untested");
  assert.equal(byId.idChecked, settled.idChecked, "the control must not change which legs carry a table id");
  assert.deepEqual(byId.missing, [], "the control must not drop a selection");
  assert.deepEqual(byId.orphans, [], "the control must not invent a selection");
  assert.deepEqual(
    byId.mismatchedIds,
    [{ selection: selectionOf(ledger[1]!), ledgerId: ledger[0]!.id, tableId: ledger[1]!.id }],
    "a relabelled leg must be named against the id its table keys it by",
  );

  // (b) A fabricated leg: a document the ledger already names, a case no table row claims.
  const victim = ledger[0]!;
  const fabricated: CensusLeg[] = [...ledger, { id: "fabricated-leg", document: victim.document, caseName: "fabricated-case" }];
  const bySelection = censusLegs(fabricated, table);
  assert.deepEqual(bySelection.orphans, [victim.document + "#fabricated-case"], "a fabricated leg must be named by its selection");
  assert.deepEqual(bySelection.missing, [], "a fabricated leg claims nothing the tables also claim");
  assert.deepEqual(bySelection.duplicateIds, [], "a fabricated leg must not be reported as an id collision");
  assert.deepEqual(documentsOf(fabricated), documentsOf(ledger), "the document path set is unchanged, so a path-set census could not have seen this");

  // (c) The other direction: a table row that keeps its document and changes only its case.
  const renamedRow = LEG_ROWS[LEG_ROWS.length - 1]!;
  const renamed = table.map((row) =>
    row.document === renamedRow.document && row.caseName === renamedRow.caseName ? { ...row, caseName: "renamed-case" } : row,
  );
  const byTable = censusLegs(ledger, renamed);
  assert.deepEqual(byTable.missing, [renamedRow.document + "#renamed-case"], "a table row naming a selection the ledger does not carry must be named");
  assert.deepEqual(byTable.orphans, [renamedRow.document + "#" + (renamedRow.caseName ?? "")], "the ledger leg that row stopped covering must be named too");
  assert.deepEqual(documentsOf(renamed), documentsOf(table), "the document path set is unchanged, so a path-set census could not have seen this either");
});
