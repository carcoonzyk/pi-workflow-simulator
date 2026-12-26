import test from "node:test";
import assert from "node:assert/strict";
import { analyzeScenarioTree } from "../../src/dedupe/index.ts";
import { issueCodes, issuePointers, makeDedupeFixture, reportOf, unreadableOf } from "./fixtures.ts";

/**
 * Refusals are data (ticket #62; the loader's issue vocabulary from #51).
 *
 * A scan over a real tree meets broken documents, and the report has to keep
 * going: one unreadable sibling must not blind it to the rest, and every refusal
 * must name the field it refused (code + JSON pointer), not just "failed". A whole
 * *directory* that cannot be read is a different thing and refuses to analyze at
 * all - silently returning an empty report would look like "no duplicates here".
 */
const RUN_DIR = "scenarios/drafts/incident/run-1";

test("a broken case does not blind the report to the good cases of the same pack", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/mixed.pack.json`,
      fixture.pack([
        fixture.packCase("good"),
        fixture.packCase("broken", { checks: [{ name: "outputs-absolute", predicate: "output.bindings@1", with: null }] }),
      ]),
    );
    const report = reportOf(fixture.analyze());

    assert.equal(report.scanned.files, 1);
    assert.equal(report.scanned.cases, 1, "the good case is still analyzed");
    assert.equal(report.refusals.length, 1);
    const [refusal] = report.refusals;
    assert.ok(refusal);
    assert.equal(refusal.kind, "pack");
    assert.equal(refusal.caseName, "broken");
    assert.equal(refusal.caseIndex, 1);
    assert.equal(refusal.file, fixture.pathOf(`${RUN_DIR}/mixed.pack.json`));
    assert.deepEqual(issueCodes(refusal.issues), ["invalid-type"]);
    assert.deepEqual(issuePointers(refusal.issues), ["/cases/1/checks/0/with"], "the pointer addresses the case inside the pack");
  } finally {
    fixture.dispose();
  }
});

test("a document-wide pack defect is one refusal with the pack-level pointer", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/unique-names.pack.json`, fixture.pack([fixture.packCase("same"), fixture.packCase("same")]));
    const report = reportOf(fixture.analyze());

    assert.equal(report.scanned.cases, 0);
    assert.equal(report.refusals.length, 1);
    const [refusal] = report.refusals;
    assert.ok(refusal);
    assert.equal(refusal.kind, "pack");
    assert.equal(refusal.caseName, null, "no case is selected: the pack itself is refused");
    assert.equal(refusal.caseIndex, null);
    assert.deepEqual(issueCodes(refusal.issues), ["invalid-value"]);
    assert.deepEqual(issuePointers(refusal.issues), ["/cases/1/name"]);
    assert.deepEqual(report.findings, []);
  } finally {
    fixture.dispose();
  }
});

test("a legacy .ts scenario and a README are not scenario documents", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.writeRaw(`${RUN_DIR}/README.md`, "# notes\n");
    fixture.writeRaw(`${RUN_DIR}/legacy.ts`, "export const scenario = {};\n");
    fixture.writeRaw(`${RUN_DIR}/notes.pack.json.bak`, "{}\n");
    const report = reportOf(fixture.analyze());

    assert.equal(report.scanned.files, 0, "only *.scenario.json and *.pack.json are analyzed");
    assert.equal(report.scanned.cases, 0);
    assert.deepEqual(report.groups, []);
    assert.deepEqual(report.findings, []);
    assert.deepEqual(report.refusals, []);
  } finally {
    fixture.dispose();
  }
});

test("an empty tree reports zeroes instead of looking green", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.writeRaw("scenarios/drafts/incident/run-1/.keep", "");
    const report = reportOf(fixture.analyze());
    assert.deepEqual(report.scanned, { files: 0, cases: 0 });
    assert.deepEqual(report.cases, []);
    assert.deepEqual(report.findings, []);
  } finally {
    fixture.dispose();
  }
});

test("a relative root and a missing directory are refused by name, not as an empty report", () => {
  const fixture = makeDedupeFixture();
  try {
    const relative = unreadableOf(analyzeScenarioTree({ root: "scenarios/drafts" }));
    assert.deepEqual(issueCodes(relative), ["invalid-path"], "a relative root never resolves against the shell cwd");

    const missing = unreadableOf(fixture.analyze("scenarios"));
    assert.deepEqual(issueCodes(missing), ["unreadable-source"], "a missing directory is an IO refusal");
    assert.match(missing[0]?.message ?? "", /scenarios/u, "the refusal names the path it tried to read");
  } finally {
    fixture.dispose();
  }
});

test("a file passed where a directory is expected is an IO refusal", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/file.scenario.json`, fixture.single());
    const issues = unreadableOf(fixture.analyze(`${RUN_DIR}/file.scenario.json`));
    assert.deepEqual(issueCodes(issues), ["unreadable-source"]);
    assert.match(issues[0]?.message ?? "", /file\.scenario\.json/u);
  } finally {
    fixture.dispose();
  }
});
