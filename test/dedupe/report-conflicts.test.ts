import test from "node:test";
import assert from "node:assert/strict";
import { findingsOf, makeDedupeFixture, reportOf } from "./fixtures.ts";

/**
 * Reference conflicts (ticket #62; contract #43 section 3: "reference 冲突硬失败").
 *
 * Two entries may never claim one logical identity. The discriminator says which
 * repair applies:
 *
 * - `reference`: two **different files** were published under one
 *   `<family>/<carrier>--<case>`; one of them has to be renamed.
 * - `path-and-case`: one **realpath** was reached twice (a symlink alias), so the
 *   catalog index would list the same document twice.
 *
 * The same underlying collision is reported exactly once: when a symlink aliases a
 * file the reference is duplicated *as well*, and two findings for one document
 * pair would inflate the census a human is supposed to triage.
 */
const RUN_DIR = "scenarios/drafts/incident/run-1";

function meta(name: string): Record<string, unknown> {
  return { family: "workflow-closeout", name, title: `${name} case` };
}

test("two files claiming one reference are a hard reference conflict", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write("scenarios/drafts/incident/run-1/alpha.scenario.json", fixture.single({ meta: meta("shared") }));
    fixture.write("scenarios/drafts/incident/run-2/beta.scenario.json", fixture.single({ meta: meta("shared") }));
    const report = reportOf(fixture.analyze());

    const conflicts = findingsOf(report, "reference-conflict");
    assert.equal(conflicts.length, 1);
    const [conflict] = conflicts;
    assert.ok(conflict);
    assert.equal(conflict.action, "hard-error");
    assert.equal(conflict.conflict, "reference");
    assert.equal(conflict.reference, "workflow-closeout/shared");
    assert.equal(new Set(conflict.cases.map((entry) => entry.file)).size, 2, "two different files claim the identity");
    // The two documents also happen to be behaviourally identical; the two
    // conclusions are independent and both have to be visible.
    assert.equal(findingsOf(report, "exact-duplicate").length, 1);
  } finally {
    fixture.dispose();
  }
});

test("a subtree reachable only through a symlink is analyzed, not silently skipped", () => {
  const fixture = makeDedupeFixture();
  try {
    // The real directory sits outside the analyzed root (elsewhere in the scenarios
    // tree, so the loader can derive its profile); the only way to reach it from the
    // analyzed root is the link. A walk that ignored directory links would report
    // "no cases" and hide every duplicate inside.
    fixture.write("scenarios/drafts/hidden/linked.scenario.json", fixture.single({ meta: meta("linked") }));
    fixture.link(fixture.pathOf("scenarios/drafts/hidden"), "scenarios/catalog/linked-dir");
    const report = reportOf(fixture.analyze("scenarios/catalog"));

    assert.deepEqual(report.refusals, []);
    assert.equal(report.scanned.files, 1);
    assert.equal(report.cases[0]?.reference, "workflow-closeout/linked");
    assert.equal(report.cases[0]?.sourceKind, "draft", "the profile comes from the realpath, not from the link's directory");
  } finally {
    fixture.dispose();
  }
});

test("a link cycle terminates instead of descending forever", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/one.scenario.json`, fixture.single({ meta: meta("one") }));
    fixture.link(fixture.pathOf("scenarios/drafts"), `${RUN_DIR}/cycle`);
    const report = reportOf(fixture.analyze("scenarios/drafts"));

    assert.equal(report.scanned.files, 1, "the cycle link adds no second traversal");
    assert.equal(report.scanned.cases, 1);
    assert.deepEqual(report.findings, []);
  } finally {
    fixture.dispose();
  }
});

test("one realpath reached through a symlink is a path-and-case conflict", () => {
  const fixture = makeDedupeFixture();
  try {
    const real = fixture.write("scenarios/drafts/incident/run-1/aliased.scenario.json", fixture.single({ meta: meta("aliased") }));
    fixture.link(real, "scenarios/drafts/incident/run-1/alias.scenario.json");
    const report = reportOf(fixture.analyze());
    assert.equal(report.scanned.cases, 2, "both directory entries were walked");

    const conflicts = findingsOf(report, "reference-conflict");
    assert.equal(conflicts.length, 1, "one underlying identity collision, reported once");
    const [conflict] = conflicts;
    assert.ok(conflict);
    assert.equal(conflict.conflict, "path-and-case", "the alias collapses to one realpath, which the index cannot publish twice");
    assert.equal(conflict.cases[0]?.file, conflict.cases[1]?.file);
  } finally {
    fixture.dispose();
  }
});
