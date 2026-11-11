/**
 * The incident ledger gate (C1, pi-workflow-simulator#24).
 *
 * Five things are machine-checked, because five things can be true in prose while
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
 *    cannot drift from data.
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
import { sha256Bytes } from "../../src/vendor/manifest.ts";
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
