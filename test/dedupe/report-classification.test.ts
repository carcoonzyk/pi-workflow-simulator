import test from "node:test";
import assert from "node:assert/strict";
import { findingsOf, makeDedupeFixture, passCheck, reportOf } from "./fixtures.ts";
import type { DedupeFinding } from "../../src/dedupe/index.ts";

/**
 * The three report conclusions (contract #43 sections 3-4, ticket #62).
 *
 * Two rules drive every assertion here:
 *
 * 1. `mechanism-candidate` is **not** a duplicate. A candidate says "same carrier,
 *    same target, same arguments, same invariants, same failure shape - a human may
 *    want these as two cases of one pack"; it never says "these are the same case".
 * 2. A different target digest, a different `args` or a different failure shape is
 *    never merged, no matter how similar the text looks (contract #43 Q4).
 *
 * A cross-file conclusion is the exception that proves rule 1: two *different*
 * files with one behaviour are an `exact-duplicate` even when their names differ,
 * because the digest describes behaviour, not the file that carries it.
 */
const RUN_DIR = "scenarios/drafts/incident/run-1";

function meta(name: string): Record<string, unknown> {
  return { family: "workflow-closeout", name, title: `${name} case` };
}

/** A check with one different parameter: same predicate, different invariant strictness. */
function strictCheck(): Record<string, unknown> {
  return { name: "verdict-is-pass", predicate: "result.field@1", with: { path: "/verdict", op: "equals", expected: "FAIL" } };
}

function switchLabel(finding: DedupeFinding): string {
  // No default arm: the closed union is the reason downstream code cannot silently
  // grow a fourth conclusion (contract #43 fixes exactly three).
  switch (finding.kind) {
    case "exact-duplicate":
      return `duplicate:${finding.digest}:${String(finding.cases.length)}`;
    case "reference-conflict":
      return `conflict:${finding.conflict}:${finding.reference}`;
    case "mechanism-candidate":
      return `candidate:${finding.signature.resultShape}:${String(finding.cases.length)}`;
  }
}

test("two files with one behaviour are reported as one exact duplicate", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/one.scenario.json`, fixture.single({ meta: meta("one") }));
    fixture.write(`${RUN_DIR}/two.scenario.json`, fixture.single({ meta: meta("two") }));
    const report = reportOf(fixture.analyze());

    const duplicates = findingsOf(report, "exact-duplicate");
    assert.equal(duplicates.length, 1);
    const [duplicate] = duplicates;
    assert.ok(duplicate);
    assert.equal(duplicate.action, "human-merge-review", "a duplicate is reported for a human, never merged by the tool");
    assert.deepEqual(
      duplicate.cases.map((entry) => entry.reference).sort(),
      ["workflow-closeout/one", "workflow-closeout/two"],
    );
    for (const entry of duplicate.cases) assert.equal(entry.digest, duplicate.digest, "the finding names the digest it measured");
    assert.equal(findingsOf(report, "reference-conflict").length, 0, "two different names are not a reference conflict");
    assert.equal(findingsOf(report, "mechanism-candidate").length, 0, "an exact duplicate must not also be a candidate");
  } finally {
    fixture.dispose();
  }
});

test("two identical cases inside one pack are one exact duplicate, not an implicit merge", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/dupe.pack.json`, fixture.pack([fixture.packCase("first"), fixture.packCase("second")]));
    const report = reportOf(fixture.analyze());
    assert.equal(report.scanned.files, 1);
    assert.equal(report.scanned.cases, 2);

    const duplicates = findingsOf(report, "exact-duplicate");
    assert.equal(duplicates.length, 1);
    const [duplicate] = duplicates;
    assert.ok(duplicate);
    assert.deepEqual(
      duplicate.cases.map((entry) => [entry.caseName, entry.file.split("/").pop()]),
      [
        ["first", "dupe.pack.json"],
        ["second", "dupe.pack.json"],
      ],
      "the same file contributes two cases; the case name is what distinguishes them",
    );
    assert.equal(new Set(duplicate.cases.map((entry) => entry.digest)).size, 1);
  } finally {
    fixture.dispose();
  }
});

test("same carrier, target and args with different invariants is a mechanism candidate", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/candidate.pack.json`,
      fixture.pack([fixture.packCase("pass-expected", { checks: [passCheck()] }), fixture.packCase("fail-expected", { checks: [strictCheck()] })]),
    );
    const report = reportOf(fixture.analyze());

    const candidates = findingsOf(report, "mechanism-candidate");
    assert.equal(candidates.length, 1);
    const [candidate] = candidates;
    assert.ok(candidate);
    assert.equal(candidate.action, "human-merge-review");
    assert.equal(candidate.cases.length, 2);
    assert.equal(candidate.signature.family, "workflow-closeout");
    assert.equal(candidate.signature.carrier, "carrier-pack");
    assert.deepEqual(candidate.signature.predicateIds, ["result.field@1"]);
    assert.equal(candidate.signature.resultShape, "a@1=return");
    assert.equal(findingsOf(report, "exact-duplicate").length, 0, "a candidate is not a duplicate conclusion");
  } finally {
    fixture.dispose();
  }
});

test("one carrier with two target digests is two groups and never a candidate", () => {
  const fixture = makeDedupeFixture();
  try {
    // Same family + carrier in two pack files (the file-level identity repeats, the
    // case references do not), different target bytes. A pack can never hold two
    // targets, so this is the reachable shape of "same carrier, new target".
    fixture.write(`${RUN_DIR}/target-new.pack.json`, fixture.pack([fixture.packCase("one"), fixture.packCase("two")]));
    fixture.write(
      `${RUN_DIR}/target-old.pack.json`,
      fixture.pack([fixture.packCase("three"), fixture.packCase("four")], { target: { path: fixture.targetPath, sha256: "0".repeat(64) } }),
    );
    const report = reportOf(fixture.analyze());
    assert.equal(report.scanned.cases, 4);

    assert.equal(report.groups.length, 2, "a different targetSha is a different pack, by definition");
    assert.deepEqual(
      report.groups.map((group) => group.cases.length),
      [2, 2],
      "each group holds exactly the cases of one target",
    );
    assert.equal(findingsOf(report, "mechanism-candidate").length, 0, "a mechanism is never shared across target digests");
    assert.equal(findingsOf(report, "reference-conflict").length, 0, "the four case references are distinct");
    const duplicates = findingsOf(report, "exact-duplicate");
    assert.equal(duplicates.length, 2, "one duplicate set per target, never a set that mixes two targets");
    for (const duplicate of duplicates) {
      assert.equal(new Set(duplicate.cases.map((entry) => entry.targetSha256)).size, 1);
    }
    assert.notEqual(report.cases[0]?.digest, report.cases[3]?.digest, "the target digest is part of the case identity");
  } finally {
    fixture.dispose();
  }
});

test("one carrier with two argument sets is two groups and never a candidate", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/args-w1.pack.json`, fixture.pack([fixture.packCase("one"), fixture.packCase("two")], { args: { wave: "W1" } }));
    fixture.write(`${RUN_DIR}/args-w2.pack.json`, fixture.pack([fixture.packCase("three"), fixture.packCase("four")], { args: { wave: "W2" } }));
    const report = reportOf(fixture.analyze());
    assert.equal(report.scanned.cases, 4);

    assert.equal(report.groups.length, 2, "arguments are part of the case identity, so these are two different packs");
    assert.deepEqual(
      report.groups.map((group) => group.args.wave).sort(),
      ["W1", "W2"],
    );
    assert.equal(findingsOf(report, "mechanism-candidate").length, 0, "the same behaviour under different arguments is not one mechanism");
    assert.equal(findingsOf(report, "exact-duplicate").length, 2);
    for (const duplicate of findingsOf(report, "exact-duplicate")) {
      assert.equal(new Set(duplicate.cases.map((entry) => entry.argsDigest)).size, 1);
    }
  } finally {
    fixture.dispose();
  }
});

test("a different failure shape is not a candidate: return and throw stay apart", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/shape.pack.json`,
      fixture.pack([
        fixture.packCase("returns", { results: [{ when: { key: "a" }, return: { ok: true } }], expect: { verdict: "PASS" } }),
        fixture.packCase("throws", {
          results: [{ when: { key: "a" }, throw: { name: "Error", message: "boom" } }],
          expect: { verdict: "SIMULATION_ERROR" },
        }),
      ]),
    );
    const report = reportOf(fixture.analyze());

    assert.equal(report.groups.length, 1, "one pack, one target, one argument set: they do share a group");
    assert.equal(report.groups[0]?.cases.length, 2);
    assert.deepEqual(report.findings, [], "different failure shapes must never be reported as duplicates or candidates");
    assert.deepEqual(
      report.cases.map((entry) => entry.resultShape).sort(),
      ["a@1=return", "a@1=throw"],
    );
  } finally {
    fixture.dispose();
  }
});

test("different predicate ids are not a candidate", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/predicates.pack.json`,
      fixture.pack([
        fixture.packCase("by-result", { checks: [passCheck()] }),
        fixture.packCase("by-count", { checks: [{ name: "launch-once", predicate: "launch.count@1", with: { key: "a", expected: 1 } }] }),
      ]),
    );
    const report = reportOf(fixture.analyze());

    assert.equal(report.groups.length, 1);
    assert.deepEqual(report.findings, [], "a different invariant is a different mechanism, so it is not a merge candidate");
    assert.deepEqual(report.cases.map((entry) => entry.predicateIds).sort(), [["launch.count@1"], ["result.field@1"]]);
  } finally {
    fixture.dispose();
  }
});

test("a group is the family/carrier/targetSha/args unit a human reviews", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/grouped.pack.json`,
      fixture.pack([fixture.packCase("pass-expected", { checks: [passCheck()] }), fixture.packCase("fail-expected", { checks: [strictCheck()] })], {
        args: { wave: "W4", lane: "B3" },
      }),
    );
    const report = reportOf(fixture.analyze());

    assert.equal(report.groups.length, 1);
    const [group] = report.groups;
    assert.ok(group);
    assert.equal(group.family, "workflow-closeout");
    assert.equal(group.carrier, "carrier-pack");
    assert.equal(group.targetSha256, report.cases[0]?.targetSha256);
    assert.deepEqual(group.args, { wave: "W4", lane: "B3" });
    assert.equal(group.argsDigest, report.cases[0]?.argsDigest);
    assert.deepEqual(
      group.cases.map((entry) => entry.caseName).sort(),
      ["fail-expected", "pass-expected"],
    );
  } finally {
    fixture.dispose();
  }
});

test("findings are closed-vocabulary data a downstream consumer can switch on", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/one.scenario.json`, fixture.single({ meta: meta("one") }));
    fixture.write(`${RUN_DIR}/two.scenario.json`, fixture.single({ meta: meta("two") }));
    fixture.write(
      `${RUN_DIR}/candidate.pack.json`,
      fixture.pack([fixture.packCase("pass-expected", { checks: [passCheck()] }), fixture.packCase("fail-expected", { checks: [strictCheck()] })]),
    );
    const report = reportOf(fixture.analyze());

    assert.deepEqual(new Set(report.findings.map((finding) => finding.kind)), new Set(["exact-duplicate", "mechanism-candidate"]));
    assert.deepEqual(
      JSON.parse(JSON.stringify(report.findings)),
      report.findings,
      "a finding carries no functions, no undefined and no bigint: it is a serializable conclusion",
    );
    for (const finding of report.findings) {
      assert.match(switchLabel(finding), /^(duplicate|conflict|candidate):/u);
      assert.ok(finding.fingerprint.length > 0, "every finding has a stable identity");
      assert.ok(finding.cases.length >= 2, "a conclusion is always about at least two cases");
    }
  } finally {
    fixture.dispose();
  }
});
