import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, symlinkSync } from "node:fs";
import { promoteCandidate } from "../../src/lifecycle/index.ts";
import type { LifecycleRefusal, PromotionRequest, PromotionResult } from "../../src/lifecycle/types.ts";
import { makePromotionFixture, reviewFor, type PromotionFixture } from "./support.ts";

/**
 * Every way a promotion says no (lifecycle #40 section 3, 8-9; ticket #61).
 *
 * Two facts are measured for each refusal, not just the code: the candidate is
 * **read only** until PASS ("审核期间只读 candidate") and the catalog tree is
 * untouched ("FAIL/pending 与审核中改版永不进入 catalog"). A refusal that still
 * rewrote the candidate would be a gate that destroys the thing it judged.
 */
const CANDIDATE = "workflow-closeout/single-case.scenario.json";
const DRAFT = "scenarios/drafts/incident/run-1/single.scenario.json";

function refusalOf(result: PromotionResult): LifecycleRefusal {
  assert.equal(result.ok, false, "the promotion must refuse here");
  return result.ok ? (undefined as never) : result.refusal;
}

function request(fixture: PromotionFixture, candidatePath: string, overrides: Partial<PromotionRequest> = {}): PromotionRequest {
  return {
    packageRoot: fixture.packageRoot,
    candidatesRoot: fixture.candidatesRoot,
    catalogRoot: fixture.catalogRoot,
    candidatePath,
    reviewer: "reviewer",
    requester: "author",
    // Only hash the candidate when the test did not supply its own review: a test
    // for a missing candidate has no bytes to bind.
    reviewSource: overrides.reviewSource ?? reviewFor(fixture.sha256Of(candidatePath)),
    runTeeth: fixture.runTeeth,
    ...overrides,
  };
}

test("a candidate path that does not exist is named as missing", async () => {
  const fixture = makePromotionFixture();
  try {
    const missing = fixture.pathOf("scenarios/candidates/workflow-closeout/nope.scenario.json");
    const result = await promoteCandidate(request(fixture, missing, { reviewSource: reviewFor("0".repeat(64)) }));
    assert.equal(refusalOf(result).code, "candidate-missing");
  } finally {
    fixture.dispose();
  }
});

test("a draft outside scenarios/candidates cannot be promoted", async () => {
  const fixture = makePromotionFixture();
  try {
    const draftPath = fixture.base.write(DRAFT, fixture.candidate());
    const before = fixture.snapshot();
    const refusal = refusalOf(await promoteCandidate(request(fixture, draftPath)));
    assert.equal(refusal.code, "candidate-outside-candidates");
    assert.deepEqual(fixture.snapshot(), before, "no catalog byte moved");
  } finally {
    fixture.dispose();
  }
});

test("a symlinked candidate is refused instead of followed", async () => {
  const fixture = makePromotionFixture();
  try {
    const target = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const targetBytes = readFileSync(target);
    const link = fixture.pathOf("scenarios/candidates/workflow-closeout/linked.scenario.json");
    symlinkSync(target, link);
    const refusal = refusalOf(await promoteCandidate(request(fixture, link)));
    assert.equal(refusal.code, "candidate-symlink");
    assert.deepEqual(readFileSync(target), targetBytes, "the real candidate was not touched");
  } finally {
    fixture.dispose();
  }
});

test("a malformed document is refused with A1's located issues", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.base.writeRaw("scenarios/candidates/workflow-closeout/broken.scenario.json", "{ not json ");
    const result = await promoteCandidate(request(fixture, candidatePath));
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "candidate-invalid");
    assert.match(refusal.message, /malformed-json|invalid-json|unreadable/u);
  } finally {
    fixture.dispose();
  }
});

test("missing review comment: refused, candidate and catalog untouched", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const bytes = readFileSync(candidatePath);
    const tree = fixture.tree();
    const before = fixture.snapshot();
    const result = await promoteCandidate(request(fixture, candidatePath, { reviewSource: () => ({ ok: true, comments: [] }) }));
    assert.equal(refusalOf(result).code, "review-comment-missing");
    assert.deepEqual(fixture.snapshot(), before);
    assert.deepEqual(readFileSync(candidatePath), bytes);
    assert.deepEqual(fixture.tree(), tree);
  } finally {
    fixture.dispose();
  }
});

test("review written by somebody else: refused", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const before = fixture.snapshot();
    const result = await promoteCandidate(request(fixture, candidatePath, { reviewSource: reviewFor(fixture.sha256Of(candidatePath), { author: "author" }) }));
    assert.equal(refusalOf(result).code, "review-author-not-reviewer");
    assert.deepEqual(fixture.snapshot(), before);
  } finally {
    fixture.dispose();
  }
});

test("self review is refused: the reviewer must be fresh", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const before = fixture.snapshot();
    const result = await promoteCandidate(
      request(fixture, candidatePath, { reviewer: "author", reviewSource: reviewFor(fixture.sha256Of(candidatePath), { author: "author" }) }),
    );
    assert.equal(refusalOf(result).code, "review-not-fresh");
    assert.deepEqual(fixture.snapshot(), before);
  } finally {
    fixture.dispose();
  }
});

test("a pending review cannot promote", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const before = fixture.snapshot();
    const result = await promoteCandidate(request(fixture, candidatePath, { reviewSource: reviewFor(fixture.sha256Of(candidatePath), { verdict: "PENDING" }) }));
    assert.equal(refusalOf(result).code, "review-verdict-pending");
    assert.deepEqual(fixture.snapshot(), before);
  } finally {
    fixture.dispose();
  }
});

test("a FAIL review cannot promote", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const before = fixture.snapshot();
    const result = await promoteCandidate(request(fixture, candidatePath, { reviewSource: reviewFor(fixture.sha256Of(candidatePath), { verdict: "FAIL" }) }));
    assert.equal(refusalOf(result).code, "review-verdict-failed");
    assert.deepEqual(fixture.snapshot(), before);
  } finally {
    fixture.dispose();
  }
});

test("a teeth mismatch blocks the move even when the review passed", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(
      CANDIDATE,
      fixture.candidate({ teeth: fixture.teethFor("workflow-closeout/witness-case", ["verdict-is-pass", "never-fails"]) }),
    );
    const before = fixture.snapshot();
    const tree = fixture.tree();
    const result = await promoteCandidate(request(fixture, candidatePath));
    assert.equal(refusalOf(result).code, "teeth-mismatch");
    assert.deepEqual(fixture.snapshot(), before);
    assert.deepEqual(fixture.tree(), tree, "a failed teeth rerun leaves no trace in the package tree");
  } finally {
    fixture.dispose();
  }
});

test("bytes changed after the review must be reviewed again, not promoted", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const reviewedSha = fixture.sha256Of(candidatePath);
    const reviewed = reviewFor(reviewedSha);

    // The author revises the candidate while the review is still open.
    fixture.base.write("scenarios/candidates/" + CANDIDATE, fixture.candidate({ meta: { family: "workflow-closeout", name: "single-case", title: "Revised after review" } }));
    const finalSha = fixture.sha256Of(candidatePath);
    assert.notEqual(finalSha, reviewedSha, "the revision really changed the bytes");

    const refused = refusalOf(await promoteCandidate(request(fixture, candidatePath, { reviewSource: reviewed })));
    assert.equal(refused.code, "review-sha-mismatch");
    assert.match(refused.message, new RegExp(reviewedSha, "u"), "the pre-revision sha is named");
    assert.match(refused.message, new RegExp(finalSha, "u"), "the final sha is named");
    // targets/target.js is the fixture's own frozen asset (W9/oracle ruling: a
    // published target is a catalog asset), so it is part of the tree before and
    // after; what the refusal must leave untouched is everything else.
    assert.deepEqual(
      fixture.snapshot().files,
      ["targets/target.js", "workflow-closeout/witness-case.scenario.json"],
      "the refused revision published nothing",
    );

    // Re-review round 2 on the final bytes is what unblocks it.
    const promoted = await promoteCandidate(request(fixture, candidatePath, { reviewSource: reviewFor(finalSha, { round: 2 }) }));
    assert.equal(promoted.ok, true, promoted.ok ? "" : `refused with ${promoted.refusal.code}: ${promoted.refusal.message}`);
    if (promoted.ok) {
      assert.equal(promoted.receipt.sha256, finalSha);
      assert.equal(promoted.receipt.round, 2);
    }
  } finally {
    fixture.dispose();
  }
});
