import test from "node:test";
import assert from "node:assert/strict";
import { assessReview, parseReviewComment } from "../../src/lifecycle/index.ts";
import type { LifecycleRefusal, LifecycleResult, ReviewBinding } from "../../src/lifecycle/types.ts";
import { REVIEW_ISSUE, reviewBody, reviewComment, threadOf } from "./support.ts";

/**
 * The review gate (lifecycle #40 section 3; ticket #61 acceptance).
 *
 * "PASS 后才原子移动到 catalog ... 文件 sha 必须与 reviewer 评论一致；FAIL/pending
 * 永不进入 catalog" and "非 reviewer 本人 / 非 fresh / 缺评论 / sha 不符均拒绝".
 *
 * A verdict is never read from the candidate: it is read from the reviewer's own
 * comment at `reviewRef`, and it only counts when it names the exact bytes being
 * promoted. Every refusal below is a distinct name, because "the promotion failed"
 * cannot tell an operator which of the four rules was broken.
 */
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function bindingOf(result: LifecycleResult<ReviewBinding>): ReviewBinding {
  assert.equal(result.ok, true, result.ok ? "" : `refused with ${result.refusal.code}: ${result.refusal.message}`);
  return result.ok ? result.value : (undefined as never);
}

function refusalOf(result: LifecycleResult<unknown>): LifecycleRefusal {
  assert.equal(result.ok, false, "the gate must refuse here");
  return result.ok ? (undefined as never) : result.refusal;
}

test("parseReviewComment reads the round, the digest and the verdict off the comment body", () => {
  const parsed = parseReviewComment(reviewBody({ round: 3, sha256: SHA_A, verdict: "PASS" }));
  assert.deepEqual(bindingOf(parsed), { verdict: "PASS", round: 3, sha256: SHA_A });
});

test("parseReviewComment refuses a comment that carries no verdict line", () => {
  const refusal = refusalOf(parseReviewComment("## Review\n\nlooks fine to me, ship it\n"));
  assert.equal(refusal.code, "review-evidence-incomplete");
  assert.match(refusal.message, /VERDICT/u);
});

test("parseReviewComment refuses a record that omits the bytes it reviewed", () => {
  const refusal = refusalOf(parseReviewComment(`REVIEW ROUND: 1\nVERDICT: PASS\n`));
  assert.equal(refusal.code, "review-evidence-incomplete");
  assert.match(refusal.message, /REVIEW SHA256/u);
});

test("parseReviewComment refuses a record that omits the review round", () => {
  const refusal = refusalOf(parseReviewComment(`REVIEW SHA256: ${SHA_A}\nVERDICT: PASS\n`));
  assert.equal(refusal.code, "review-evidence-incomplete");
  assert.match(refusal.message, /REVIEW ROUND/u);
});

test("a fresh reviewer's PASS bound to the exact bytes is the one accepted answer", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ body: reviewBody({ round: 1, sha256: SHA_A, verdict: "PASS" }) })),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  assert.deepEqual(bindingOf(result), { verdict: "PASS", round: 1, sha256: SHA_A });
});

test("the gate refuses when the review comment named by reviewRef does not exist", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ id: 77 })),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  assert.equal(refusalOf(result).code, "review-comment-missing");
});

test("a comment filed on another issue does not become this review", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ issue: "pi-workflow-simulator#99" })),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  assert.equal(refusalOf(result).code, "review-comment-missing");
});

test("the gate refuses a comment written by somebody other than the reviewer", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ author: "someone-else", body: reviewBody({ round: 1, sha256: SHA_A, verdict: "PASS" }) })),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  const refusal = refusalOf(result);
  assert.equal(refusal.code, "review-author-not-reviewer");
  assert.match(refusal.message, /someone-else/u);
  assert.match(refusal.message, /reviewer/u);
});

test("a PENDING verdict can never leave the candidate pending state", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ body: reviewBody({ round: 1, sha256: SHA_A, verdict: "PENDING" }) })),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  assert.equal(refusalOf(result).code, "review-verdict-pending");
});

test("a FAIL verdict can never enter the catalog", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ body: reviewBody({ round: 1, sha256: SHA_A, verdict: "FAIL" }) })),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  assert.equal(refusalOf(result).code, "review-verdict-failed");
});

test("a reviewer who is the author is not a fresh reviewer", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ author: "author", body: reviewBody({ round: 1, sha256: SHA_A, verdict: "PASS" }) })),
    reviewer: "author",
    requester: "author",
    actualSha256: SHA_A,
  });
  const refusal = refusalOf(result);
  assert.equal(refusal.code, "review-not-fresh");
  assert.match(refusal.message, /fresh/u);
});

test("a PASS the reviewer already superseded with a later round is not fresh", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(
      reviewComment({ id: 41, body: reviewBody({ round: 1, sha256: SHA_A, verdict: "PASS" }) }),
      reviewComment({ id: 42, body: reviewBody({ round: 2, sha256: SHA_B, verdict: "PENDING" }) }),
    ),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  const refusal = refusalOf(result);
  assert.equal(refusal.code, "review-not-fresh");
  assert.match(refusal.message, /round 2/u);
});

test("bytes changed after the review are refused: the reviewed sha is not the final sha", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ body: reviewBody({ round: 1, sha256: SHA_A, verdict: "PASS" }) })),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_B,
  });
  const refusal = refusalOf(result);
  assert.equal(refusal.code, "review-sha-mismatch");
  assert.match(refusal.message, new RegExp(SHA_A, "u"), "the message names the sha the reviewer bound");
  assert.match(refusal.message, new RegExp(SHA_B, "u"), "the message names the sha the bytes now have");
});

test("an unreadable review source is a named refusal, not an exception", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: () => ({ ok: false, refusal: { code: "review-source-unavailable", message: "onedev is unreachable", path: "" } }),
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  assert.equal(refusalOf(result).code, "review-source-unavailable");
});

test("a source that throws is reported as an unavailable source", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: () => {
      throw new Error("socket hang up");
    },
    reviewer: "reviewer",
    requester: "author",
    actualSha256: SHA_A,
  });
  const refusal = refusalOf(result);
  assert.equal(refusal.code, "review-source-unavailable");
  assert.match(refusal.message, /socket hang up/u);
});

test("an empty reviewer identity cannot be checked for freshness", async () => {
  const result = await assessReview({
    reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
    source: threadOf(reviewComment({ body: reviewBody({ round: 1, sha256: SHA_A, verdict: "PASS" }) })),
    reviewer: " ",
    requester: "author",
    actualSha256: SHA_A,
  });
  assert.equal(refusalOf(result).code, "review-identity-invalid");
});
