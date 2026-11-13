import test from "node:test";
import assert from "node:assert/strict";
import { clearPackSchemaCache, packSchemaDigest } from "../../../src/scenario/compile/index.ts";
import { validatePackCaseAgainstProfile, validatePackDocumentAgainstProfile } from "../../../src/scenario/compile/pack-schema.ts";
import { scenarioSchemaSha256 } from "../../../src/scenario/json/index.ts";

const SHA256 = /^[0-9a-f]{64}$/u;

test("the pack schema digest is stable, content-addressed and distinct from the single profile", () => {
  const draft = packSchemaDigest("draft");
  assert.match(draft, SHA256);
  assert.equal(packSchemaDigest("draft"), draft, "the digest is a function of the schema bytes, not of the call");
  assert.notEqual(packSchemaDigest("catalog"), draft, "the two profiles are different contracts");
  assert.notEqual(draft, scenarioSchemaSha256("draft"), "a pack schema is not the single-scenario schema");
});

test("only compiled validators are cached: clearing the cache changes no verdict", () => {
  const malformed = {
    contractVersion: 2,
    meta: { family: "workflow-closeout", carrier: "carrier-pack", title: "pack" },
    target: { path: "/targets/target.js", sha256: "0".repeat(64) },
    args: {},
    cases: [],
  };
  const before = validatePackDocumentAgainstProfile("draft", malformed).map((issue) => issue.code + "@" + issue.pointer);
  assert.ok(before.length > 0, "the fixture must really be refused");
  clearPackSchemaCache();
  const after = validatePackDocumentAgainstProfile("draft", malformed).map((issue) => issue.code + "@" + issue.pointer);
  assert.deepEqual(after, before, "the cache is an optimisation, never the contract");

  const caseIssues = validatePackCaseAgainstProfile(
    "draft",
    { name: "only", title: "case", results: [], checks: [], expect: { verdict: "PASS" } },
    3,
  );
  assert.deepEqual(caseIssues.map((issue) => issue.pointer), ["/cases/3/checks"]);
  assert.equal(caseIssues[0]?.code, "invalid-value");
});
