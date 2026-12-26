import test from "node:test";
import assert from "node:assert/strict";
import { validatePackCaseAgainstProfile, validatePackDocumentAgainstProfile } from "../../../src/scenario/compile/pack-schema.ts";
import { validateDocumentAgainstProfile } from "../../../src/scenario/json/schema.ts";

/**
 * #95 S4b: the composed-schema digest had no consumer outside this file, and the
 * cache-reset hook existed only so this file could observe a fresh compile. What
 * stays pinned is the live contract: the pack envelope/case vocabulary, the case
 * pointer addressing, and the fact that a pack schema is not the single-scenario
 * schema.
 *
 * The pack/single-scenario distinction is asserted here at the validation surfaces
 * instead of through a digest nobody reads. The *draft vs catalog* profile pair is
 * pinned where it is actually observable — `test/scenario/compile/pack-build.test.ts`
 * (the catalog pack's `/cases/0/teeth` pointer) and
 * `test/scenario/compile/path-contract.test.ts` — not by this file, which only
 * exercises the draft profile.
 */

const MALFORMED_PACK = {
  contractVersion: 2,
  meta: { family: "workflow-closeout", carrier: "carrier-pack", title: "pack" },
  target: { path: "/targets/target.js", sha256: "0".repeat(64) },
  args: {},
  cases: [],
};

test("pack validation is a pure function of the document, never of a warm cache", () => {
  const before = validatePackDocumentAgainstProfile("draft", MALFORMED_PACK).map((issue) => issue.code + "@" + issue.pointer);
  assert.ok(before.length > 0, "the fixture must really be refused");
  const after = validatePackDocumentAgainstProfile("draft", MALFORMED_PACK).map((issue) => issue.code + "@" + issue.pointer);
  assert.deepEqual(after, before, "the cache is an optimisation, never the contract");
});

test("a pack document is not a single scenario, and one case addresses its pointer into the pack", () => {
  assert.ok(
    validateDocumentAgainstProfile("draft", MALFORMED_PACK).length > 0,
    "the pack carrier is a different contract from the single-scenario schema",
  );
  const caseIssues = validatePackCaseAgainstProfile(
    "draft",
    { name: "only", title: "case", results: [], checks: [], expect: { verdict: "PASS" } },
    3,
  );
  assert.deepEqual(caseIssues.map((issue) => issue.pointer), ["/cases/3/checks"]);
  assert.equal(caseIssues[0]?.code, "invalid-value");
});
