import test from "node:test";
import assert from "node:assert/strict";
import { packCaseName, packCaseReference, parseCaseReference } from "../../../src/scenario/compile/reference.ts";
import { documentKindOf, selectScenarioCase } from "../../../src/scenario/compile/selection.ts";
import { DRAFT_PACK, DRAFT_SINGLE, makeCompileFixture } from "./fixtures.ts";
import { usageOf } from "./outcomes.ts";

test("the document kind is read from the file name, not from the document", () => {
  assert.equal(documentKindOf("/a/scenarios/drafts/x/y.scenario.json"), "single");
  assert.equal(documentKindOf("/a/scenarios/drafts/x/y.pack.json"), "pack");
  assert.equal(documentKindOf("/a/scenarios/legacy.ts"), null);
  assert.equal(documentKindOf("/a/scenarios/x.json"), null, "a bare .json is neither grammar");
});

test("a pack case reference is <family>/<carrier>--<case> and parses back", () => {
  const reference = packCaseReference("workflow-closeout", "carrier-pack", "lost-verdict");
  assert.equal(reference, "workflow-closeout/carrier-pack--lost-verdict");
  assert.equal(
    reference,
    "workflow-closeout/" + packCaseName("carrier-pack", "lost-verdict"),
    "the name segment has exactly one spelling, so the reference cannot drift from it",
  );
  // #95 fix round 1: the grammar is module-internal; the assertion that the spelling
  // matches it is the parse below, which is strictly stronger than a regex match.
  const parsed = parseCaseReference(reference);
  if (!parsed.ok) assert.fail(`the pack reference must parse: ${parsed.issue.message}`);
  assert.deepEqual(parsed.reference, {
    family: "workflow-closeout",
    carrier: "carrier-pack",
    caseName: "lost-verdict",
  });
});

test("a single scenario reference carries no case", () => {
  const parsed = parseCaseReference("workflow-closeout/lost-verdict");
  if (!parsed.ok) assert.fail(`the single reference must parse: ${parsed.issue.message}`);
  assert.deepEqual(parsed.reference, {
    family: "workflow-closeout",
    carrier: "lost-verdict",
    caseName: null,
  });
});

test("a malformed reference is a named usage refusal, not a guess", () => {
  for (const reference of [
    "workflow-closeout",
    "Workflow-closeout/lost",
    "workflow-closeout/--case",
    "workflow-closeout/carrier--",
    "workflow-closeout/a/b",
    "workflow-closeout/carrier----case",
  ]) {
    const parsed = parseCaseReference(reference);
    if (parsed.ok) assert.fail(`${reference} must not parse`);
    assert.equal(parsed.issue.code, "invalid-case-reference", reference);
  }
});

test("a pack without a case is a usage error", () => {
  const selection = selectScenarioCase({ documentKind: "pack", caseNames: ["first", "second"] });
  if (selection.ok) assert.fail("a pack needs an explicit case");
  assert.equal(selection.issue.code, "case-required");
  assert.match(selection.issue.message, /case/u, "the message says which option is missing");
});

test("a single scenario with a case is a usage error", () => {
  const selection = selectScenarioCase({ documentKind: "single", case: "first" });
  if (selection.ok) assert.fail("a single scenario has no cases");
  assert.equal(selection.issue.code, "case-not-allowed");
});

test("a case the pack does not declare is a usage error naming the declared set", () => {
  const selection = selectScenarioCase({
    documentKind: "pack",
    case: "missing",
    caseNames: ["first", "second"],
  });
  if (selection.ok) assert.fail("an undeclared case cannot be selected");
  assert.equal(selection.issue.code, "unknown-case");
  assert.match(selection.issue.message, /missing/u);
  assert.match(selection.issue.message, /first, second/u, "the refusal lists what the pack really declares");
});

test("a catalogId that already names a case cannot be given a second one", () => {
  const selection = selectScenarioCase({
    documentKind: "pack",
    catalogReference: "workflow-closeout/carrier--first",
    case: "first",
    caseNames: ["first", "second"],
  });
  if (selection.ok) assert.fail("the case was selected twice");
  assert.equal(selection.issue.code, "duplicate-case-selection");
});

test("a catalogId that names a case selects it without an explicit case", () => {
  const selection = selectScenarioCase({
    documentKind: "pack",
    catalogReference: "workflow-closeout/carrier--second",
    caseNames: ["first", "second"],
  });
  if (!selection.ok) assert.fail(`the embedded case must select: ${selection.issue.message}`);
  assert.equal(selection.caseName, "second");
});

test("a catalogId that names a single scenario forbids an explicit case", () => {
  const selection = selectScenarioCase({
    documentKind: "single",
    catalogReference: "workflow-closeout/lost-verdict",
    case: "first",
  });
  if (selection.ok) assert.fail("a single scenario has no cases");
  assert.equal(selection.issue.code, "case-not-allowed");
});

test("compile refuses a case on a single scenario before it reads the case table", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(DRAFT_SINGLE, fixture.single());
    assert.equal(usageOf(fixture.compile(DRAFT_SINGLE, "some-case")).code, "case-not-allowed");
  } finally {
    fixture.dispose();
  }
});

test("compile refuses a pack without a case, an unknown case, and a non-JSON source", () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(
      DRAFT_PACK,
      fixture.pack([fixture.packCase("first"), fixture.packCase("second")]),
    );
    assert.equal(usageOf(fixture.compile(DRAFT_PACK)).code, "case-required");
    assert.equal(usageOf(fixture.compile(DRAFT_PACK, "third")).code, "unknown-case");
    fixture.writeRaw("scenarios/legacy.ts", "export default {};\n");
    assert.equal(usageOf(fixture.compile("scenarios/legacy.ts")).code, "unsupported-document");
  } finally {
    fixture.dispose();
  }
});
