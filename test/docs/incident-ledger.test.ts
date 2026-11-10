/**
 * The incident ledger gate (C1, pi-workflow-simulator#24).
 *
 * Five things are machine-checked, because five things can be true in prose while
 * being false in the repository:
 *
 * 1. **coverage** - every authored scenario module under `scenarios/r1..r8` is
 *    registered exactly once (and no entry points at a module that no longer
 *    exists). Both directions, over the directory tree, with the shared helper
 *    modules declared as data;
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
import { basename, dirname, join, relative, resolve, sep } from "node:path";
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
import { SCENARIO_MODULES } from "./scenario-modules.ts";

/** Every batch directory, in corpus order (R7/R8 are the v0.2 additions). */
const BATCH_DIRS = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"] as const;

/**
 * Files under `scenarios/r1..r8/` that are deliberately **not** legs: the shared
 * `definition.ts` of an incident (args/table/checks), the R2 control definition,
 * and R5's ledger parser. Registering one of these as a leg would break the
 * one-module-one-leg rule, so the census names them instead of ignoring them.
 */
const HELPER_MODULES: readonly string[] = [
  "scenarios/r1/definition.ts",
  "scenarios/r2/control.ts",
  "scenarios/r2/definition.ts",
  "scenarios/r3/definition.ts",
  "scenarios/r4/definition.ts",
  "scenarios/r5/definition.ts",
  "scenarios/r5/ledger.ts",
  "scenarios/r6/definition.ts",
  "scenarios/r7/definition.ts",
  "scenarios/r8/definition.ts",
];

/**
 * Every `.ts` file under one batch directory, at **any depth**, repo-relative and
 * sorted. Recursive on purpose: `scenarios/rN/sub/leg.ts` would otherwise escape the
 * census while `SCENARIO_MODULES` could still register it (review W5 of #28). `.js`
 * targets stay out of the census by extension - they are targets, not legs, exactly
 * as in `r5/targets` and `r6/targets`.
 */
function authoredModules(): string[] {
  const files: string[] = [];
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(REPO_ROOT, rel), { withFileTypes: true })) {
      if (entry.isDirectory()) walk(rel + "/" + entry.name);
      else if (entry.isFile() && entry.name.endsWith(".ts")) files.push(rel + "/" + entry.name);
    }
  };
  for (const dir of BATCH_DIRS) walk("scenarios/" + dir);
  return files.sort();
}

/** The `SOURCE.md` of the fixture a target belongs to, or null for a scenario-local target. */
function fixtureSourceDoc(targetPath: string): string | null {
  if (!targetPath.startsWith("scenarios/fixtures/")) return null;
  const segments = targetPath.split("/");
  const fixture = segments.slice(0, 3).join("/");
  const doc = join(REPO_ROOT, fixture, "SOURCE.md");
  return existsSync(doc) ? doc : null;
}

/** `projectPath#number`, the OneDev reference format the corpus uses. */
const TICKET_REF = /^[a-z][a-z0-9-]*#[1-9][0-9]*$/u;

test("the ledger registers every authored scenario module under scenarios/r1..r8, and nothing else", () => {
  const files = authoredModules();
  const ledger = ALL_LEGS.map((leg) => leg.scenarioPath);

  assert.equal(new Set(ledger).size, ledger.length, "a scenario module may be registered once");
  for (const helper of HELPER_MODULES) {
    assert.ok(files.includes(helper), "declared helper module is missing: " + helper);
    assert.ok(!ledger.includes(helper), "a shared helper must not be registered as a leg: " + helper);
  }

  const unregistered = files.filter((file) => !ledger.includes(file) && !HELPER_MODULES.includes(file));
  const stale = ledger.filter((file) => !files.includes(file));
  assert.deepEqual(unregistered, [], "scenario modules with no ledger entry (add them to docs/incidents/entries/): " + unregistered.join(", "));
  assert.deepEqual(stale, [], "ledger entries whose scenario module is gone: " + stale.join(", "));
  assert.deepEqual([...files].sort(), [...ledger, ...HELPER_MODULES].sort(), "the census must be an identity, not a subset");

  assert.deepEqual(INCIDENTS.map((incident) => incident.id), [...BATCH_DIRS], "every batch incident, in corpus order");
  for (const incident of INCIDENTS) {
    for (const leg of incident.legs) {
      assert.equal(leg.scenarioPath, "scenarios/" + incident.id + "/" + leg.id + ".ts", "a leg id is its scenario stem inside its incident's own directory");
      assert.ok(SCENARIO_MODULES.has(leg.scenarioPath), "no imported module for " + leg.scenarioPath);
      assert.equal(leg.targetPath.includes("\\"), false, leg.id + ": target paths are POSIX");
      assert.equal(leg.targetPath.startsWith("/"), false, leg.id + ": target paths are repo-relative");
    }
  }
});

test("every declared digest equals the bytes on disk, the scenario module and the fixture's SOURCE.md", () => {
  const sourceDocs = new Set<string>();
  for (const leg of ALL_LEGS) {
    const target = join(REPO_ROOT, leg.targetPath);
    assert.ok(existsSync(target), leg.id + ": target is not on disk at " + leg.targetPath);
    assert.equal(sha256Bytes(readFileSync(target)), leg.targetSha256, leg.id + ": declared digest is not the bytes on disk");

    const definition = SCENARIO_MODULES.get(leg.scenarioPath);
    assert.ok(definition !== undefined, leg.id + ": no scenario module");
    assert.equal(definition.target.sha256, leg.targetSha256, leg.id + ": the scenario pins a different digest");
    assert.equal(
      resolve(dirname(join(REPO_ROOT, leg.scenarioPath)), definition.target.path),
      target,
      leg.id + ": the scenario's target.path does not resolve to the declared target",
    );

    const doc = fixtureSourceDoc(leg.targetPath);
    if (doc === null) continue;
    sourceDocs.add(relative(REPO_ROOT, doc).split(sep).join("/"));
    assert.ok(
      readFileSync(doc, "utf8").includes(leg.targetSha256),
      leg.id + ": " + leg.targetSha256 + " is not quoted in " + relative(REPO_ROOT, doc),
    );
  }
  assert.deepEqual(
    [...sourceDocs].sort(),
    [
      "scenarios/fixtures/parallel-chains/SOURCE.md",
      "scenarios/fixtures/pipeline-lanes/SOURCE.md",
      "scenarios/fixtures/truncation/SOURCE.md",
      "scenarios/fixtures/wave-gate/SOURCE.md",
    ],
    "the SOURCE.md cross-check must cover all frozen fixtures, not a single one",
  );
});

test("every declared verdict and failed check is the scenario module's own expectation", () => {
  for (const leg of ALL_LEGS) {
    const definition = SCENARIO_MODULES.get(leg.scenarioPath);
    assert.ok(definition !== undefined, leg.id + ": no scenario module");
    assert.equal(leg.verdict, definition.expect.verdict, leg.id + ": declared verdict is not the scenario's expectation");
    assert.deepEqual([...leg.failedChecks], [...(definition.expect.failedChecks ?? [])], leg.id + ": declared red checks are not the scenario's expectation");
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
