import test from "node:test";
import assert from "node:assert/strict";
import { loadJsonScenario } from "../../../src/scenario/json/index.ts";
import type { ValidationIssue } from "../../../src/scenario/json/index.ts";
import { CATALOG_RELATIVE, DRAFT_RELATIVE, catalogDocument, draftDocument, json, makeJsonScenarioFixture } from "./fixtures.ts";

/**
 * Pure semantic layer (lane A1, pi-workflow-simulator#51; contract #38 sections 3
 * and 5).
 *
 * JSON Schema cannot express "failedChecks must be a subset of the check names"
 * or "a violation names at least one check", so those live in a pure predicate
 * over the already schema-valid document. Every case here is one of the false
 * greens the project exists to prevent: an empty check table, a duplicated
 * selector, an expectation that contradicts its own verdict.
 */
function issuesIn(document: unknown, relative = DRAFT_RELATIVE): readonly ValidationIssue[] {
  const fixture = makeJsonScenarioFixture();
  try {
    const result = loadJsonScenario({ path: fixture.write(relative, json(document)) });
    assert.equal(result.ok, false, `expected a refusal for ${JSON.stringify(document)}`);
    return result.ok ? [] : result.issues;
  } finally {
    fixture.dispose();
  }
}

function assertIssue(issues: readonly ValidationIssue[], code: string, pointer: string): ValidationIssue {
  const found = issues.find((issue) => issue.code === code && issue.pointer === pointer);
  assert.ok(found, `expected ${code} at ${pointer}, got ${JSON.stringify(issues.map((i) => [i.code, i.pointer, i.message]))}`);
  return found;
}

test("check names are unique", () => {
  const issues = issuesIn(
    draftDocument({
      checks: [
        { name: "same", predicate: "no-failed-call" },
        { name: "same", predicate: "output-contains", with: { text: "x" } },
      ],
    }),
  );
  const issue = assertIssue(issues, "duplicate-check-name", "/checks/1/name");
  assert.equal(issue.kind, "semantic");
});

test("a PASS expectation cannot carry failed checks", () => {
  const issues = issuesIn(draftDocument({ expect: { verdict: "PASS", failedChecks: ["verdict-line-present"] } }));
  assertIssue(issues, "expect-unexpected-failed-checks", "/expect/failedChecks");
});

test("a VIOLATION expectation must name at least one failed check", () => {
  const issues = issuesIn(draftDocument({ expect: { verdict: "VIOLATION" } }));
  assertIssue(issues, "expect-missing-failed-checks", "/expect/failedChecks");
});

test("failedChecks must reference declared checks, without repeats", () => {
  const unknown = issuesIn(draftDocument({ expect: { verdict: "VIOLATION", failedChecks: ["no-such-check"] } }));
  assertIssue(unknown, "unknown-failed-check", "/expect/failedChecks/0");

  const repeated = issuesIn(
    draftDocument({
      expect: { verdict: "VIOLATION", failedChecks: ["verdict-line-present", "verdict-line-present"] },
    }),
  );
  assertIssue(repeated, "duplicate-failed-check", "/expect/failedChecks/1");
});

test("a VIOLATION expectation with a precise subset is accepted", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const document = draftDocument({ expect: { verdict: "VIOLATION", failedChecks: ["no-stalled-lane"] } });
    const result = loadJsonScenario({ path: fixture.write(DRAFT_RELATIVE, json(document)) });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.issues));
  } finally {
    fixture.dispose();
  }
});

test("two result entries may not answer the same selector", () => {
  const issues = issuesIn(
    draftDocument({
      results: [
        { when: { key: "worker" }, return: { ok: true } },
        { when: { key: "worker", occurrence: 1 }, throw: { name: "E", message: "m" } },
      ],
    }),
  );
  assertIssue(issues, "duplicate-selector", "/results/1/when");

  const distinct = makeJsonScenarioFixture();
  try {
    const document = draftDocument({
      results: [
        { when: { key: "worker", occurrence: 1 }, return: { ok: true } },
        { when: { key: "worker", occurrence: 2 }, return: { ok: false } },
      ],
    });
    const result = loadJsonScenario({ path: distinct.write(DRAFT_RELATIVE, json(document)) });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.issues));
  } finally {
    distinct.dispose();
  }
});

test("a draft incident source needs issues, runId or note", () => {
  const empty = issuesIn(draftDocument({ source: { kind: "incident", issues: [] } }));
  assertIssue(empty, "invalid-value", "/source/issues");

  const fixture = makeJsonScenarioFixture();
  try {
    const withRunId = draftDocument({ source: { kind: "incident", issues: [], runId: "run-1" } });
    const result = loadJsonScenario({ path: fixture.write(DRAFT_RELATIVE, json(withRunId)) });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.issues));
  } finally {
    fixture.dispose();
  }
});

test("a synthetic source refuses incident fields", () => {
  const issues = issuesIn(draftDocument({ source: { kind: "synthetic", rationale: "because", issues: ["proj#1"] } }));
  assertIssue(issues, "unknown-field", "/source/issues");

  const missing = issuesIn(draftDocument({ source: { kind: "synthetic" } }));
  assertIssue(missing, "missing-required", "/source/rationale");
});

test("a catalog requires source, teeth and reviewRef", () => {
  const bare = catalogDocument();
  delete bare["source"];
  delete bare["teeth"];
  delete bare["reviewRef"];
  const issues = issuesIn(bare, CATALOG_RELATIVE);
  assertIssue(issues, "missing-required", "/source");
  assertIssue(issues, "missing-required", "/teeth");
  assertIssue(issues, "missing-required", "/reviewRef");
});

test("a catalog incident source needs complete issue references", () => {
  const empty = issuesIn(catalogDocument({ source: { kind: "incident", issues: [] } }), CATALOG_RELATIVE);
  assertIssue(empty, "invalid-value", "/source/issues");

  const incomplete = issuesIn(catalogDocument({ source: { kind: "incident", issues: ["no-hash"] } }), CATALOG_RELATIVE);
  assertIssue(incomplete, "invalid-value", "/source/issues/0");
});

test("teeth controls are rerunnable evidence, not file existence", () => {
  assertIssue(issuesIn(catalogDocument({ teeth: { controls: [] } }), CATALOG_RELATIVE), "invalid-value", "/teeth/controls");

  const badKind = catalogDocument({
    teeth: { controls: [{ kind: "vibes", scenario: "workflow-closeout/lost-verdict", report: "/mnt/tmp/r.json", failedChecks: ["x"] }] },
  });
  assertIssue(issuesIn(badKind, CATALOG_RELATIVE), "invalid-value", "/teeth/controls/0/kind");

  const relativeReport = catalogDocument({
    teeth: { controls: [{ kind: "mutation", scenario: "workflow-closeout/lost-verdict", report: "r.json", failedChecks: ["x"] }] },
  });
  assertIssue(issuesIn(relativeReport, CATALOG_RELATIVE), "invalid-value", "/teeth/controls/0/report");

  const emptyFailures = catalogDocument({
    teeth: { controls: [{ kind: "mutation", scenario: "workflow-closeout/lost-verdict", report: "/mnt/tmp/r.json", failedChecks: [] }] },
  });
  assertIssue(issuesIn(emptyFailures, CATALOG_RELATIVE), "invalid-value", "/teeth/controls/0/failedChecks");
});

test("reviewRef points at one external comment and cannot self-report a verdict", () => {
  assertIssue(issuesIn(catalogDocument({ reviewRef: { issue: "pi-workflow-simulator#51", comment: 0 } }), CATALOG_RELATIVE), "invalid-value", "/reviewRef/comment");
  assertIssue(issuesIn(catalogDocument({ reviewRef: { issue: "no-hash", comment: 1 } }), CATALOG_RELATIVE), "invalid-value", "/reviewRef/issue");

  const selfReported = catalogDocument({ reviewRef: { issue: "pi-workflow-simulator#51", comment: 12, verdict: "PASS" } });
  assertIssue(issuesIn(selfReported, CATALOG_RELATIVE), "unknown-field", "/reviewRef/verdict");
});
