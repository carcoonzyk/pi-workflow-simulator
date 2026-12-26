import test from "node:test";
import assert from "node:assert/strict";
import { fingerprintTree, findingsOf, makeDedupeFixture, reportOf } from "./fixtures.ts";

/**
 * The read-only boundary (ticket #62: "报告不触发写操作"; lifecycle #40 Q6).
 *
 * "It returned a report" is not evidence that nothing was written, so this leg
 * fingerprints every file under the analyzed root - sha256, size, nanosecond
 * mtime and inode - and compares the two lists. mtime and inode are in the
 * comparison on purpose: a rewrite with identical bytes would keep the digest but
 * move both, and that is exactly the damage a "normalizing" analyzer would do.
 */
const RUN_DIR = "scenarios/drafts/incident/run-1";

function meta(name: string): Record<string, unknown> {
  return { family: "workflow-closeout", name, title: `${name} case` };
}

test("the analysis leaves every analyzed file byte-identical", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/one.scenario.json`, fixture.single({ meta: meta("one") }));
    fixture.write(`${RUN_DIR}/two.scenario.json`, fixture.single({ meta: meta("two") }));
    fixture.write(`${RUN_DIR}/candidate.pack.json`, fixture.pack([fixture.packCase("first"), fixture.packCase("second")]));
    fixture.writeRaw(`${RUN_DIR}/README.md`, "# a note the walk must ignore\n");
    const before = fingerprintTree(fixture.root);

    const report = reportOf(fixture.analyze());
    assert.equal(report.scanned.files, 3, "the README is not a scenario document");
    assert.equal(report.scanned.cases, 4, "two singles plus the two cases of the pack");
    assert.ok(findingsOf(report, "exact-duplicate").length >= 1, "a report that found nothing proves nothing about writes");

    const after = fingerprintTree(fixture.root);
    assert.deepEqual(after, before, "the analysis must not rewrite, touch or delete anything it analyzed");
  } finally {
    fixture.dispose();
  }
});

test("analyzing the same bytes twice yields the same report", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/one.scenario.json`, fixture.single({ meta: meta("one") }));
    fixture.write(`${RUN_DIR}/two.scenario.json`, fixture.single({ meta: meta("two") }));
    const before = fingerprintTree(fixture.root);

    const first = reportOf(fixture.analyze());
    const second = reportOf(fixture.analyze());

    assert.deepEqual(second, first, "no cache and no accumulated state: same bytes, same report");
    assert.deepEqual(fingerprintTree(fixture.root), before, "and still no write in between");
    assert.deepEqual(
      second.findings.map((finding) => finding.fingerprint),
      first.findings.map((finding) => finding.fingerprint),
      "the finding order is stable, so two reports can be diffed",
    );
  } finally {
    fixture.dispose();
  }
});
