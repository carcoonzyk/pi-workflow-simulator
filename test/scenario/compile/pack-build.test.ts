import test from "node:test";
import assert from "node:assert/strict";
import { packBuildOk } from "../../../src/scenario/compile/index.ts";
import { CATALOG_PACK, DRAFT_PACK, caseTeeth, catalogMeta, makeCompileFixture, sha256Of } from "./fixtures.ts";
import { buildInvalidOf, builtOf, compiledOf, issueCodes, issuePointers, ranOf } from "./outcomes.ts";

test("a valid draft pack builds every case and they share the pack identity", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(DRAFT_PACK, fixture.pack([fixture.packCase("first"), fixture.packCase("second")]));
    const build = builtOf(fixture.build(DRAFT_PACK));
    assert.equal(packBuildOk(build), true);
    assert.deepEqual(build.cases.map((entry) => entry.caseName), ["first", "second"]);
    assert.deepEqual(build.cases.map((entry) => entry.status), ["compiled", "compiled"]);

    const compiled = build.cases.map((entry) => {
      if (entry.status !== "compiled") assert.fail(`case ${entry.index} must compile`);
      return entry.scenario;
    });
    assert.deepEqual(
      compiled.map((entry) => entry.identity.reference),
      ["workflow-closeout/carrier-pack--first", "workflow-closeout/carrier-pack--second"],
    );
    const packPath = fixture.pathOf(DRAFT_PACK);
    const packSha = sha256Of(packPath);
    assert.deepEqual(
      compiled.map((entry) => entry.identity.sha256),
      [packSha, packSha],
      "contract #43: every case of one pack shares the pack scenarioSha",
    );
    assert.deepEqual(
      compiled.map((entry) => entry.identity.path),
      [packPath, packPath],
    );
    assert.equal(compiled[0]?.identity.sourceKind, "draft");
    assert.equal(build.sourceKind, "draft");
    assert.equal(build.reference, "workflow-closeout/carrier-pack");
    assert.equal(build.sha256, packSha);
    // Shared pack fields are composed into each case's definition, per #43 section 1.
    assert.equal(compiled[0]?.definition.target.path, fixture.targetPath);
    assert.equal(compiled[1]?.definition.target.sha256, fixture.digest());
    // jsonc-parser builds null-prototype objects; the values are what matter here.
    assert.deepEqual({ ...compiled[0]?.definition.args }, { wave: "W1" });
  } finally {
    fixture.dispose();
  }
});

test("an unselected broken case blocks the build but not the selected case's run", async () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(
      DRAFT_PACK,
      fixture.pack([
        fixture.packCase("good"),
        fixture.packCase("broken", { checks: [{ name: "ghost", predicate: "output-contains" }] }),
      ]),
    );
    const build = builtOf(fixture.build(DRAFT_PACK));
    assert.deepEqual(build.cases.map((entry) => entry.status), ["compiled", "invalid"]);
    assert.equal(packBuildOk(build), false, "a pack with a broken case is not buildable");
    const broken = build.cases[1];
    if (broken === undefined || broken.status !== "invalid") assert.fail("case #1 must be the refused one");
    assert.equal(broken.caseName, "broken");
    assert.deepEqual(issueCodes(broken.issues), ["invalid-value"]);
    assert.deepEqual(issuePointers(broken.issues), ["/cases/1/checks/0/predicate"]);

    // The acceptance clause: the good case still compiles and still runs.
    const selected = compiledOf(fixture.compile(DRAFT_PACK, "good"));
    assert.equal(selected.identity.reference, "workflow-closeout/carrier-pack--good");
    const ran = ranOf(await fixture.run(DRAFT_PACK, { case: "good" }));
    assert.equal(ran.run.verdict, "PASS");
    assert.equal(ran.run.expectation.matched, true);
  } finally {
    fixture.dispose();
  }
});

test("a structurally broken case stays on its own entry", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(
      DRAFT_PACK,
      fixture.pack([
        fixture.packCase("first", { target: { path: "/elsewhere/target.js", sha256: "0".repeat(64) } }),
        fixture.packCase("second"),
      ]),
    );
    const build = builtOf(fixture.build(DRAFT_PACK));
    assert.deepEqual(build.cases.map((entry) => entry.status), ["invalid", "compiled"]);
    const first = build.cases[0];
    if (first === undefined || first.status !== "invalid") assert.fail("case #0 must be refused");
    assert.deepEqual(issueCodes(first.issues), ["unknown-field"]);
    assert.deepEqual(issuePointers(first.issues), ["/cases/0/target"], "a case may not override the target binding");
    assert.equal(
      compiledOf(fixture.compile(DRAFT_PACK, "second")).identity.reference,
      "workflow-closeout/carrier-pack--second",
    );
  } finally {
    fixture.dispose();
  }
});

test("a pack needs two carrier cases", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(DRAFT_PACK, fixture.pack([fixture.packCase("only")]));
    const issues = buildInvalidOf(fixture.build(DRAFT_PACK));
    assert.deepEqual(issueCodes(issues), ["invalid-value"]);
    assert.deepEqual(issuePointers(issues), ["/cases"]);
    assert.match(issues[0]?.message ?? "", /at least 2/u);
    assert.deepEqual(issueCodes(requireInvalid(fixture.compile(DRAFT_PACK, "only"))), ["invalid-value"]);
  } finally {
    fixture.dispose();
  }
});

test("duplicate case names are refused before any case can be selected", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(DRAFT_PACK, fixture.pack([fixture.packCase("twice"), fixture.packCase("twice")]));
    const issues = buildInvalidOf(fixture.build(DRAFT_PACK));
    assert.deepEqual(issueCodes(issues), ["invalid-value"]);
    assert.deepEqual(issuePointers(issues), ["/cases/1/name"]);
    assert.match(issues[0]?.message ?? "", /twice/u);
    assert.deepEqual(issuePointers(requireInvalid(fixture.compile(DRAFT_PACK, "twice"))), ["/cases/1/name"]);
  } finally {
    fixture.dispose();
  }
});

test("a case's own semantic contradiction is reported on its own entry", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(
      DRAFT_PACK,
      fixture.pack([
        fixture.packCase("first", { expect: { verdict: "VIOLATION", failedChecks: ["ghost-check"] } }),
        fixture.packCase("second"),
      ]),
    );
    const build = builtOf(fixture.build(DRAFT_PACK));
    assert.deepEqual(build.cases.map((entry) => entry.status), ["invalid", "compiled"]);
    const first = build.cases[0];
    if (first === undefined || first.status !== "invalid") assert.fail("case #0 must be refused");
    assert.deepEqual(issueCodes(first.issues), ["unknown-failed-check"]);
    assert.deepEqual(issuePointers(first.issues), ["/cases/0/expect/failedChecks/0"]);
  } finally {
    fixture.dispose();
  }
});

test("a pack may not carry fields outside the contract", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(
      DRAFT_PACK,
      fixture.pack([fixture.packCase("first"), fixture.packCase("second")], { provenance: "hand-written" }),
    );
    const issues = buildInvalidOf(fixture.build(DRAFT_PACK));
    assert.deepEqual(issueCodes(issues), ["unknown-field"]);
    assert.deepEqual(issuePointers(issues), ["/provenance"]);
  } finally {
    fixture.dispose();
  }
});

test("a catalog pack requires source, reviewRef and teeth on every case", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(CATALOG_PACK, fixture.pack([fixture.packCase("first"), fixture.packCase("second")]));
    assert.deepEqual(issueCodes(buildInvalidOf(fixture.build(CATALOG_PACK))), ["missing-required", "missing-required"]);
    assert.deepEqual(issuePointers(buildInvalidOf(fixture.build(CATALOG_PACK))), ["/meta/source", "/meta/reviewRef"]);

    fixture.write(
      CATALOG_PACK,
      fixture.pack([fixture.packCase("first"), fixture.packCase("second")], { meta: catalogMeta() }),
    );
    const withoutTeeth = builtOf(fixture.build(CATALOG_PACK));
    assert.deepEqual(withoutTeeth.cases.map((entry) => entry.status), ["invalid", "invalid"]);
    const first = withoutTeeth.cases[0];
    if (first === undefined || first.status !== "invalid") assert.fail("case #0 must be refused");
    assert.deepEqual(issueCodes(first.issues), ["missing-required"]);
    assert.deepEqual(issuePointers(first.issues), ["/cases/0/teeth"]);

    fixture.write(
      CATALOG_PACK,
      fixture.pack(
        [
          fixture.packCase("first", { teeth: caseTeeth("workflow-closeout/carrier-pack--first") }),
          fixture.packCase("second", { teeth: caseTeeth("workflow-closeout/carrier-pack--second") }),
        ],
        { meta: catalogMeta() },
      ),
    );
    const complete = builtOf(fixture.build(CATALOG_PACK));
    assert.equal(packBuildOk(complete), true);
    assert.equal(complete.sourceKind, "catalog");
    assert.deepEqual(
      complete.cases.map((entry) => (entry.status === "compiled" ? entry.scenario.identity.sourceKind : entry.status)),
      ["catalog", "catalog"],
    );
  } finally {
    fixture.dispose();
  }
});

test("building a single scenario file is a usage error, not a silent no-op", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write("scenarios/drafts/incident/run-1/single.scenario.json", fixture.single());
    const outcome = fixture.build("scenarios/drafts/incident/run-1/single.scenario.json");
    if (outcome.status !== "usage-error") assert.fail(`a single scenario is not a pack, saw ${outcome.status}`);
    assert.equal(outcome.usage.code, "unsupported-document");
  } finally {
    fixture.dispose();
  }
});

function requireInvalid(outcome: ReturnType<ReturnType<typeof makeCompileFixture>["compile"]>) {
  if (outcome.status !== "invalid") assert.fail(`expected an invalid pack, saw ${outcome.status}`);
  return outcome.issues;
}
