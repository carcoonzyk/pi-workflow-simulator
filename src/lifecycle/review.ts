import type { JsonScenarioReviewRef } from "../scenario/json/types.ts";
import { granted, messageOf, refused } from "./refusal.ts";
import type { LifecycleResult, ReviewBinding, ReviewSource } from "./types.ts";
import { refusal } from "./refusal.ts";

/**
 * The review gate (lifecycle #40 section 3; contract #38 section 5; ticket #61).
 *
 * `reviewRef` is a pointer, never a verdict: the candidate names a comment, and the
 * gate reads that comment's **current** body from the delivery surface. That is what
 * makes two things impossible - an author self-certifying with `reviewed: true`, and
 * a stale PASS surviving a revision - because the comment carries the digest of the
 * bytes it judged and the round it belongs to.
 *
 * The record grammar is deliberately tiny and line-anchored (a reviewer writes it,
 * a human reads it, a machine refuses anything else):
 *
 * ```text
 * REVIEW ROUND: 2
 * REVIEW SHA256: <64 hex>
 * VERDICT: PASS
 * ```
 *
 * Round freshness is scoped to the **promotion ticket**: one promotion ticket hosts
 * one candidate, so the highest round on that issue is the latest review pass, and a
 * lower round is a verdict the reviewer already replaced.
 */
const ROUND_LINE = /^REVIEW ROUND:\s*(\d+)$/u;
const SHA_LINE = /^REVIEW SHA256:\s*([0-9a-f]{64})$/u;
const VERDICT_LINE = /^VERDICT:\s*(PASS|FAIL|PENDING)$/u;

/** One parsed record, or the named reason the comment is not a record. */
export function parseReviewComment(body: string): LifecycleResult<ReviewBinding> {
  let round: number | null = null;
  let sha256: string | null = null;
  let verdict: ReviewBinding["verdict"] | null = null;
  for (const line of body.split(/\r?\n/u)) {
    const trimmed = line.trim();
    const roundMatch = ROUND_LINE.exec(trimmed);
    if (roundMatch !== null) {
      round = Number.parseInt(roundMatch[1] ?? "", 10);
      continue;
    }
    const shaMatch = SHA_LINE.exec(trimmed);
    if (shaMatch !== null) {
      sha256 = shaMatch[1] ?? null;
      continue;
    }
    const verdictMatch = VERDICT_LINE.exec(trimmed);
    if (verdictMatch !== null) verdict = verdictMatch[1] as ReviewBinding["verdict"];
  }
  if (verdict === null) {
    return refused(refusal("review-evidence-incomplete", "the comment carries no \"VERDICT: PASS|FAIL|PENDING\" line, so it states no verdict", ""));
  }
  if (round === null || !Number.isSafeInteger(round) || round < 1) {
    return refused(refusal("review-evidence-incomplete", "the comment carries no \"REVIEW ROUND: <n>\" line, so the verdict names no review pass", ""));
  }
  if (sha256 === null) {
    return refused(
      refusal("review-evidence-incomplete", "the comment carries no \"REVIEW SHA256: <64 hex>\" line, so the verdict names no bytes", ""),
    );
  }
  return granted({ verdict, round, sha256 });
}

export interface ReviewGateRequest {
  readonly reviewRef: JsonScenarioReviewRef;
  readonly source: ReviewSource;
  /** The identity the promotion expects to own the verdict. */
  readonly reviewer: string;
  /** The identity asking for the promotion; a fresh reviewer may not be this one. */
  readonly requester: string;
  /** Digest of the exact candidate bytes about to move. */
  readonly actualSha256: string;
}

/** Reads the reviewer's current verdict and refuses anything that is not one. */
export async function assessReview(request: ReviewGateRequest): Promise<LifecycleResult<ReviewBinding>> {
  const reviewer = request.reviewer.trim();
  const requester = request.requester.trim();
  if (reviewer === "" || requester === "") {
    return refused(refusal("review-identity-invalid", "the promotion must name both the reviewer and the requester; an empty identity can never be checked for freshness", ""));
  }
  if (reviewer === requester) {
    return refused(
      refusal(
        "review-not-fresh",
        `"${reviewer}" authored the change and cannot be its fresh reviewer; an independent identity must review the final bytes`,
        "",
      ),
    );
  }

  let thread;
  try {
    thread = await request.source({ issue: request.reviewRef.issue });
  } catch (error) {
    return refused(refusal("review-source-unavailable", `the review thread of ${request.reviewRef.issue} could not be read: ${messageOf(error)}`, ""));
  }
  if (!thread.ok) return refused(thread.refusal);

  const comment = thread.comments.find((candidate) => candidate.id === request.reviewRef.comment);
  if (comment === undefined || comment.issue !== request.reviewRef.issue) {
    return refused(
      refusal(
        "review-comment-missing",
        `reviewRef names comment ${request.reviewRef.comment} on ${request.reviewRef.issue}, but that comment is not in the thread`,
        "",
      ),
    );
  }
  if (comment.author !== reviewer) {
    return refused(
      refusal(
        "review-author-not-reviewer",
        `comment ${comment.id} was written by "${comment.author}", but the promotion names "${reviewer}" as the reviewer`,
        "",
      ),
    );
  }

  const parsed = parseReviewComment(comment.body);
  if (!parsed.ok) return parsed;
  const binding = parsed.value;

  // Freshness: a verdict is superseded the moment a later round exists on the ticket.
  let latestRound = binding.round;
  for (const other of thread.comments) {
    const otherBinding = parseReviewComment(other.body);
    if (otherBinding.ok && otherBinding.value.round > latestRound) latestRound = otherBinding.value.round;
  }
  if (binding.round < latestRound) {
    return refused(
      refusal(
        "review-not-fresh",
        `comment ${comment.id} records round ${binding.round}, but round ${latestRound} already exists on ${request.reviewRef.issue}; the final bytes must be reviewed again`,
        "",
      ),
    );
  }
  if (binding.verdict === "PENDING") {
    return refused(refusal("review-verdict-pending", `comment ${comment.id} is still pending; a candidate is promoted by a PASS and nothing else`, ""));
  }
  if (binding.verdict === "FAIL") {
    return refused(refusal("review-verdict-failed", `comment ${comment.id} recorded FAIL; a failed review never enters the catalog`, ""));
  }
  if (binding.sha256 !== request.actualSha256) {
    return refused(
      refusal(
        "review-sha-mismatch",
        `comment ${comment.id} bound ${binding.sha256}, but the candidate now hashes to ${request.actualSha256}; the bytes changed after the review, so the final bytes must be reviewed again`,
        "",
      ),
    );
  }
  return granted(binding);
}
