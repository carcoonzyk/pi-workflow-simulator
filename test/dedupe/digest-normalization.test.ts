import test from "node:test";
import assert from "node:assert/strict";
import {
  countCheck,
  digestOf,
  findingsOf,
  issueCodes,
  issuePointers,
  makeDedupeFixture,
  passCheck,
  reportOf,
} from "./fixtures.ts";

/**
 * Canonicalization of the exact case digest, measured through the public report
 * (contract #43 section 3, ticket #62 acceptance).
 *
 * The digest itself belongs to the compile layer (`src/scenario/compile`), and this
 * lane must not re-implement it - so every assertion below reads the digest the
 * report carries for a real case. The two directions are both required, because a
 * canonicalizer that sorts everything ("results are a table") and one that sorts
 * nothing ("order is evidence") look identical when only one side is tested:
 *
 * - `results` and `expect.failedChecks` are reordered arrays => same digest;
 * - `checks`, `controls` and arrays inside `args` keep their order => new digest;
 * - omitted optional fields equal their documented defaults, explicit `null` does not.
 */
const RUN_DIR = "scenarios/drafts/incident/run-1";

function meta(name: string): Record<string, unknown> {
  return { family: "workflow-closeout", name, title: `${name} case` };
}

test("results order and return-object key order do not change the exact case digest", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/forward.scenario.json`,
      fixture.single({
        meta: meta("forward"),
        results: [
          { when: { key: "a" }, return: { ok: true, output: "PASS" } },
          { when: { key: "b" }, return: { ok: true, output: "B" } },
        ],
      }),
    );
    fixture.write(
      `${RUN_DIR}/reverse.scenario.json`,
      fixture.single({
        meta: meta("reverse"),
        results: [
          { when: { key: "b" }, return: { output: "B", ok: true } },
          { when: { key: "a" }, return: { output: "PASS", ok: true } },
        ],
      }),
    );
    const report = reportOf(fixture.analyze());
    assert.equal(report.scanned.cases, 2);

    assert.equal(
      digestOf(report, "workflow-closeout/reverse"),
      digestOf(report, "workflow-closeout/forward"),
      "the results table answers the same launches, so the two cases are the same case",
    );
    const duplicates = findingsOf(report, "exact-duplicate");
    assert.equal(duplicates.length, 1, "one duplicate set, not zero and not one per file");
    assert.equal(duplicates[0]?.cases.length, 2);
    assert.equal(findingsOf(report, "mechanism-candidate").length, 0, "identical behaviour is a duplicate, never a candidate");
  } finally {
    fixture.dispose();
  }
});

test("checks order is a sequence, so reordering the checks changes the digest", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/checks-order.pack.json`,
      fixture.pack([
        fixture.packCase("ordered", { checks: [passCheck(), countCheck()] }),
        fixture.packCase("swapped", { checks: [countCheck(), passCheck()] }),
      ]),
    );
    const report = reportOf(fixture.analyze());

    assert.notEqual(
      digestOf(report, "workflow-closeout/carrier-pack--swapped"),
      digestOf(report, "workflow-closeout/carrier-pack--ordered"),
      "two invariants with the same names in a different order are not one case",
    );
    assert.equal(findingsOf(report, "exact-duplicate").length, 0);
    assert.equal(
      findingsOf(report, "mechanism-candidate").length,
      1,
      "same target/args/mechanism with different behaviour is a candidate for one pack, not a duplicate",
    );
  } finally {
    fixture.dispose();
  }
});

test("control order is a sequence, so reordering the steps changes the digest", () => {
  const fixture = makeDedupeFixture();
  try {
    const results = [
      { when: { key: "a" }, return: { ok: true, output: "PASS" } },
      { when: { key: "b" }, return: { ok: true, output: "B" } },
    ];
    fixture.write(
      `${RUN_DIR}/controls-forward.scenario.json`,
      fixture.single({ meta: meta("controls-forward"), results, controls: [{ resolve: { key: "a" } }, { resolve: { key: "b" } }] }),
    );
    fixture.write(
      `${RUN_DIR}/controls-reverse.scenario.json`,
      fixture.single({ meta: meta("controls-reverse"), results, controls: [{ resolve: { key: "b" } }, { resolve: { key: "a" } }] }),
    );
    const report = reportOf(fixture.analyze());

    assert.notEqual(
      digestOf(report, "workflow-closeout/controls-reverse"),
      digestOf(report, "workflow-closeout/controls-forward"),
      "a control list is ordered evidence; swapping the steps changes what the run means",
    );
    assert.equal(findingsOf(report, "exact-duplicate").length, 0);
  } finally {
    fixture.dispose();
  }
});

test("object keys in args are order-free, an array inside args is not", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/args-array-forward.scenario.json`, fixture.single({ meta: meta("args-array-forward"), args: { participants: ["alpha", "beta"] } }));
    fixture.write(`${RUN_DIR}/args-array-reverse.scenario.json`, fixture.single({ meta: meta("args-array-reverse"), args: { participants: ["beta", "alpha"] } }));
    fixture.write(`${RUN_DIR}/args-keys-forward.scenario.json`, fixture.single({ meta: meta("args-keys-forward"), args: { wave: "W1", header: "h" } }));
    fixture.write(`${RUN_DIR}/args-keys-reverse.scenario.json`, fixture.single({ meta: meta("args-keys-reverse"), args: { header: "h", wave: "W1" } }));
    const report = reportOf(fixture.analyze());
    assert.equal(report.scanned.cases, 4);

    assert.notEqual(
      digestOf(report, "workflow-closeout/args-array-reverse"),
      digestOf(report, "workflow-closeout/args-array-forward"),
      "the participant list is dispatched in order, so a reversed list is a different argument",
    );
    assert.equal(digestOf(report, "workflow-closeout/args-keys-reverse"), digestOf(report, "workflow-closeout/args-keys-forward"), "object keys carry no order");
    assert.equal(
      report.groups.filter((group) => group.args.participants !== undefined).length,
      2,
      "the reordered participant arrays are two different argument groups, not one",
    );
    const duplicates = findingsOf(report, "exact-duplicate");
    assert.equal(duplicates.length, 1);
    assert.deepEqual(
      duplicates[0]?.cases.map((entry) => entry.reference).sort(),
      ["workflow-closeout/args-keys-forward", "workflow-closeout/args-keys-reverse"],
    );
  } finally {
    fixture.dispose();
  }
});

test("omitted occurrence, controls and failedChecks are the documented defaults", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/sparse.scenario.json`, fixture.single({ meta: meta("sparse") }));
    fixture.write(
      `${RUN_DIR}/explicit.scenario.json`,
      fixture.single({
        meta: meta("explicit"),
        results: [{ when: { key: "a", occurrence: 1 }, return: { ok: true, output: "PASS" } }],
        controls: [],
        expect: { verdict: "PASS", failedChecks: [] },
      }),
    );
    const report = reportOf(fixture.analyze());

    assert.equal(
      digestOf(report, "workflow-closeout/explicit"),
      digestOf(report, "workflow-closeout/sparse"),
      "occurrence=1, controls=[] and failedChecks=[] are the defaults, not authored differences",
    );
    assert.equal(findingsOf(report, "exact-duplicate").length, 1);
  } finally {
    fixture.dispose();
  }
});

test("an omitted with is the empty parameter object (single defaulting source)", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/with-absent.scenario.json`,
      // `output.bindings@1` accepts an empty parameter object, so the two spellings
      // below differ *only* in whether the field is authored at all.
      fixture.single({ meta: meta("with-absent"), checks: [{ name: "outputs-absolute", predicate: "output.bindings@1" }] }),
    );
    fixture.write(
      `${RUN_DIR}/with-empty.scenario.json`,
      fixture.single({ meta: meta("with-empty"), checks: [{ name: "outputs-absolute", predicate: "output.bindings@1", with: {} }] }),
    );
    const report = reportOf(fixture.analyze());

    assert.deepEqual(report.refusals, [], "both spellings are valid documents");
    assert.equal(digestOf(report, "workflow-closeout/with-empty"), digestOf(report, "workflow-closeout/with-absent"));
    assert.equal(findingsOf(report, "exact-duplicate").length, 1);
  } finally {
    fixture.dispose();
  }
});

test("an explicit null is a named refusal, never the missing-field default", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/with-null.scenario.json`,
      fixture.single({
        meta: meta("with-null"),
        checks: [{ name: "outputs-absolute", predicate: "output.bindings@1", with: null }],
      }),
    );
    fixture.write(`${RUN_DIR}/controls-null.scenario.json`, fixture.single({ meta: meta("controls-null"), controls: null }));
    fixture.write(
      `${RUN_DIR}/failed-checks-null.scenario.json`,
      fixture.single({ meta: meta("failed-checks-null"), expect: { verdict: "PASS", failedChecks: null } }),
    );
    const report = reportOf(fixture.analyze());

    assert.equal(report.scanned.files, 3);
    assert.equal(report.scanned.cases, 0, "none of the three documents may be normalized into a case");
    assert.deepEqual(
      report.refusals
        .map((refusal) => [refusal.file.split("/").pop(), refusal.issues[0]?.code, refusal.issues[0]?.pointer])
        .sort(),
      [
        ["controls-null.scenario.json", "invalid-type", "/controls"],
        ["failed-checks-null.scenario.json", "invalid-type", "/expect/failedChecks"],
        ["with-null.scenario.json", "invalid-type", "/checks/0/with"],
      ],
      "an explicit null must be refused at the field it names, not silently defaulted",
    );
    assert.equal(findingsOf(report, "exact-duplicate").length, 0);
  } finally {
    fixture.dispose();
  }
});

test("failedChecks is a set, so reordering it does not change the digest", () => {
  const fixture = makeDedupeFixture();
  try {
    const violation = (name: string, failedChecks: readonly string[]) =>
      fixture.single({
        meta: meta(name),
        checks: [passCheck(), countCheck()],
        expect: { verdict: "VIOLATION", failedChecks },
      });
    fixture.write(`${RUN_DIR}/failed-ab.scenario.json`, violation("failed-ab", ["verdict-is-pass", "launch-once"]));
    fixture.write(`${RUN_DIR}/failed-ba.scenario.json`, violation("failed-ba", ["launch-once", "verdict-is-pass"]));
    const report = reportOf(fixture.analyze());

    assert.deepEqual(report.refusals, []);
    assert.equal(
      digestOf(report, "workflow-closeout/failed-ba"),
      digestOf(report, "workflow-closeout/failed-ab"),
      "the expectation compares failedChecks as a set, so the authored order is not part of the case",
    );
    assert.equal(findingsOf(report, "exact-duplicate").length, 1);
  } finally {
    fixture.dispose();
  }
});

test("issue census helpers are wired: codes and pointers come from the refusal itself", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/with-null.scenario.json`, fixture.single({ meta: meta("with-null"), checks: [{ name: "x", predicate: "output.bindings@1", with: null }] }));
    const report = reportOf(fixture.analyze());
    const issues = report.refusals[0]?.issues ?? [];
    assert.deepEqual(issueCodes(issues), ["invalid-type"]);
    assert.deepEqual(issuePointers(issues), ["/checks/0/with"]);
  } finally {
    fixture.dispose();
  }
});
