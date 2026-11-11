import test from "node:test";
import assert from "node:assert/strict";
import { loadJsonScenario } from "../../../src/scenario/json/index.ts";
import type { ValidationIssue } from "../../../src/scenario/json/index.ts";
import { CATALOG_RELATIVE, DRAFT_RELATIVE, catalogDocument, draftDocument, json, makeJsonScenarioFixture } from "./fixtures.ts";

/**
 * Schema profile enforcement (lane A1, pi-workflow-simulator#51; contract #38
 * sections 1, 2 and 3).
 *
 * The three schema files are the contract's machine form: one shared base and two
 * profiles closed with unevaluatedProperties:false. These cases pin the two
 * properties a hand-written validator would get wrong - unknown fields are
 * refused everywhere, and a refusal names the exact JSON pointer.
 */
function issuesFor(path: string): readonly ValidationIssue[] {
  const result = loadJsonScenario({ path });
  assert.equal(result.ok, false, `expected a refusal for ${path}`);
  return result.ok ? [] : result.issues;
}

function assertIssue(issues: readonly ValidationIssue[], code: string, pointer: string): ValidationIssue {
  const found = issues.find((issue) => issue.code === code && issue.pointer === pointer);
  assert.ok(found, `expected ${code} at ${pointer}, got ${JSON.stringify(issues.map((i) => [i.code, i.pointer, i.message]))}`);
  return found;
}

function draftIssues(overrides: Readonly<Record<string, unknown>>): readonly ValidationIssue[] {
  return issuesOfDocument(draftDocument(overrides));
}

/** Writes a document verbatim: a deletion must not be re-filled by draftDocument's defaults. */
function issuesOfDocument(document: unknown): readonly ValidationIssue[] {
  const fixture = makeJsonScenarioFixture();
  try {
    return issuesFor(fixture.write(DRAFT_RELATIVE, json(document)));
  } finally {
    fixture.dispose();
  }
}

test("a valid draft and a valid catalog both load", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const draft = loadJsonScenario({ path: fixture.write(DRAFT_RELATIVE, json(draftDocument())) });
    assert.equal(draft.ok, true, draft.ok ? "" : JSON.stringify(draft.issues));
    const catalog = loadJsonScenario({ path: fixture.write(CATALOG_RELATIVE, json(catalogDocument())) });
    assert.equal(catalog.ok, true, catalog.ok ? "" : JSON.stringify(catalog.issues));
  } finally {
    fixture.dispose();
  }
});

test("unknown fields are refused at the envelope and inside contract objects", () => {
  const top = draftIssues({ provenance: "self-reported" });
  assertIssue(top, "unknown-field", "/provenance");
  assert.equal(top[0]?.kind, "schema");

  const meta = draftIssues({ meta: { family: "workflow-closeout", name: "lost-verdict", title: "T", owner: "lane" } });
  assertIssue(meta, "unknown-field", "/meta/owner");

  const expect = draftIssues({ expect: { verdict: "PASS", tolerance: 0.5 } });
  assertIssue(expect, "unknown-field", "/expect/tolerance");

  const target = draftIssues({ target: { path: "/mnt/tmp/t.mjs", sha256: "0".repeat(64), kind: "module" } });
  assertIssue(target, "unknown-field", "/target/kind");
});

test("missing required fields are refused by pointer", () => {
  const withoutResults = draftDocument();
  delete withoutResults["results"];
  assertIssue(issuesOfDocument(withoutResults), "missing-required", "/results");

  const withoutTitle = draftDocument();
  delete (withoutTitle["meta"] as Record<string, unknown>)["title"];
  assertIssue(issuesOfDocument(withoutTitle), "missing-required", "/meta/title");

  assertIssue(issuesOfDocument(draftDocument({ checks: [] })), "invalid-value", "/checks");
});

test("the envelope version is exactly 2", () => {
  assertIssue(draftIssues({ contractVersion: 1 }), "invalid-value", "/contractVersion");
  assertIssue(draftIssues({ contractVersion: "2" }), "invalid-type", "/contractVersion");
});

test("selectors only accept { key, occurrence? } objects", () => {
  assertIssue(draftIssues({ results: [{ when: "worker", return: { ok: true } }] }), "invalid-type", "/results/0/when");
  assertIssue(draftIssues({ results: [{ when: { occurrence: 1 }, return: {} }] }), "missing-required", "/results/0/when/key");
  assertIssue(draftIssues({ results: [{ when: { key: "worker", occurrence: 0 }, return: {} }] }), "invalid-value", "/results/0/when/occurrence");
  assertIssue(draftIssues({ results: [{ when: { key: "worker", occurrence: "1" }, return: {} }] }), "invalid-type", "/results/0/when/occurrence");
  assertIssue(draftIssues({ results: [{ when: { key: "worker", shorthand: true }, return: {} }] }), "unknown-field", "/results/0/when/shorthand");
});

test("a result entry takes exactly one of return and throw", () => {
  const both = draftIssues({ results: [{ when: { key: "worker" }, return: {}, throw: { name: "E", message: "m" } }] });
  assertIssue(both, "invalid-value", "/results/0");

  const neither = draftIssues({ results: [{ when: { key: "worker" } }] });
  assertIssue(neither, "missing-required", "/results/0/return");
  assertIssue(neither, "missing-required", "/results/0/throw");
});

test("target path is absolute or canonical package-relative, and its digest is lowercase sha256", () => {
  // W9/oracle ruling: a draft may spell its target package-relative, but only in
  // the canonical POSIX shape - an empty segment, a dot segment or a backslash is
  // still refused at the same pointer.
  assertIssue(draftIssues({ target: { path: "a//b.mjs", sha256: "0".repeat(64) } }), "invalid-value", "/target/path");
  assertIssue(draftIssues({ target: { path: "../target.mjs", sha256: "0".repeat(64) } }), "invalid-value", "/target/path");
  assertIssue(draftIssues({ target: { path: "a\\\\b.mjs", sha256: "0".repeat(64) } }), "invalid-value", "/target/path");
  assertIssue(draftIssues({ target: { path: "/mnt/tmp/t.mjs", sha256: "A".repeat(64) } }), "invalid-value", "/target/sha256");
  assertIssue(draftIssues({ target: { path: "/mnt/tmp/t.mjs", sha256: "abc" } }), "invalid-value", "/target/sha256");
});

test("meta family, name and title carry the contract grammar", () => {
  assertIssue(draftIssues({ meta: { family: "Workflow.Closeout", name: "lost-verdict", title: "T" } }), "invalid-value", "/meta/family");
  assertIssue(draftIssues({ meta: { family: "workflow-closeout", name: "Lost-Verdict", title: "T" } }), "invalid-value", "/meta/name");
  assertIssue(draftIssues({ meta: { family: "workflow-closeout", name: "lost-verdict", title: "   " } }), "invalid-value", "/meta/title");
});

test("args is an object and context.cwd is absolute", () => {
  assertIssue(draftIssues({ args: ["wave"] }), "invalid-type", "/args");
  assertIssue(draftIssues({ context: { cwd: "relative/dir" } }), "invalid-value", "/context/cwd");
  assertIssue(draftIssues({ context: { directory: "/mnt/tmp" } }), "unknown-field", "/context/directory");
});

test("a control step takes exactly one action and timeout is the literal true", () => {
  assertIssue(draftIssues({ controls: [{ timeout: false }] }), "invalid-value", "/controls/0/timeout");
  assertIssue(draftIssues({ controls: [{ resolve: { key: "worker" }, stop: "abort" }] }), "invalid-value", "/controls/0");
  assertIssue(draftIssues({ controls: [{ stop: "" }] }), "invalid-value", "/controls/0/stop");
});

test("every schema issue carries a code, a kind, a message and a JSON pointer", () => {
  const issues = draftIssues({ provenance: "x", checks: [] });
  assert.equal(issues.length > 0, true);
  for (const issue of issues) {
    assert.equal(typeof issue.code, "string");
    assert.equal(issue.kind, "schema");
    assert.equal(typeof issue.message, "string");
    assert.equal(issue.pointer.startsWith("/") || issue.pointer === "", true);
    assert.equal(typeof issue.schemaPath, "string");
  }
});
