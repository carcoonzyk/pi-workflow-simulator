/**
 * Promotion lifecycle data types (lifecycle #40 sections 3-4; contract #38 section 5;
 * contract #43 section 4; ticket #61).
 *
 * A **Promotion Candidate** is a scenario document that already satisfies the
 * catalog profile and waits for one reviewer's PASS before its bytes become
 * published evidence. This module owns exactly three things, and nothing else:
 *
 * 1. the **review gate** - the verdict is read from the reviewer's own comment at
 *    `reviewRef`, never from a field the author could write (`reviewed: true`);
 * 2. the **teeth gate** - every declared control is *rerun* and its actual failure
 *    set is compared against the declared one; a report on disk is not evidence;
 * 3. the **transaction** - stage, validate, atomically move, rebuild the index, and
 *    roll back to the exact pre-promotion tree if the index cannot be committed.
 *
 * Every way the gate says no is a name a caller can branch on. "The promotion
 * failed" is not something a promotion ticket can report, so the refusal
 * vocabulary below is closed on purpose.
 */
import type { JsonScenarioReviewRef, JsonScenarioTeeth } from "../scenario/json/types.ts";

/** Closed vocabulary of promotion refusals; each names a distinct broken rule. */
export const LIFECYCLE_REFUSAL_CODES = [
  "candidate-missing",
  "candidate-outside-candidates",
  "candidate-symlink",
  "candidate-invalid",
  "candidate-not-catalog-profile",
  "catalog-unreadable",
  "reference-conflict",
  "review-identity-invalid",
  "review-source-unavailable",
  "review-comment-missing",
  "review-author-not-reviewer",
  "review-evidence-incomplete",
  "review-not-fresh",
  "review-verdict-pending",
  "review-verdict-failed",
  "review-sha-mismatch",
  "teeth-invalid",
  "teeth-scenario-missing",
  "teeth-source-mutated",
  "teeth-run-failed",
  "teeth-mismatch",
  "staging-failed",
  "index-build-failed",
  "file-commit-failed",
  "index-commit-failed",
  "verification-failed",
  "rollback-failed",
] as const;
export type LifecycleRefusalCode = (typeof LIFECYCLE_REFUSAL_CODES)[number];

/** One named refusal: what was refused, where, and why. */
export interface LifecycleRefusal {
  readonly code: LifecycleRefusalCode;
  readonly message: string;
  /** Offending path, or the empty string when the input never became a path. */
  readonly path: string;
}

/** Tagged result of every lifecycle operation. */
export type LifecycleResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: LifecycleRefusal };

/**
 * One OneDev review comment, as the delivery surface fetched it.
 *
 * `author` is the login OneDev authenticated; the gate compares it with the
 * reviewer identity the promotion expects, so a comment can never be promoted by
 * being *copied* into a candidate.
 */
export interface ReviewComment {
  readonly id: number;
  readonly issue: string;
  readonly author: string;
  readonly body: string;
}

/**
 * The reviewer's verdict, read off the comment body.
 *
 * `round` and `sha256` are what make a verdict **bindable**: the round says which
 * review pass this is, the digest says which bytes were read. A record that omits
 * either is not evidence (contract #38 section 5: "不放 verdict，提升门禁必须直读
 * 评论并核实 fresh reviewer PASS").
 */
export interface ReviewBinding {
  readonly verdict: "PASS" | "FAIL" | "PENDING";
  readonly round: number;
  readonly sha256: string;
}

/** One review thread, or the named reason it could not be read. */
export type ReviewThreadResult =
  | { readonly ok: true; readonly comments: readonly ReviewComment[] }
  | { readonly ok: false; readonly refusal: LifecycleRefusal };

/**
 * Where review comments come from (lifecycle #40 section 3: the reviewer writes one
 * comment, the author embeds its id in `reviewRef`, the reviewer edits that same
 * comment into the verdict).
 *
 * A port, not an import: the OneDev client belongs to the delivery surface, and the
 * gate must be executable without a network by handing it the thread verbatim.
 */
export type ReviewSource = (input: { readonly issue: string }) => ReviewThreadResult | Promise<ReviewThreadResult>;

/** A teeth scenario resolved to the exact file a rerun must read. */
export interface TeethTarget {
  /** The reference the control named (single `<family>/<name>` or pack case). */
  readonly reference: string;
  readonly path: string;
  /** Pack case to simulate; null for a single scenario. */
  readonly caseName: string | null;
}

/** What one teeth rerun observed. */
export type TeethRunResult =
  | { readonly ok: true; readonly verdict: string; readonly failedChecks: readonly string[] }
  | { readonly ok: false; readonly refusal: LifecycleRefusal };

/**
 * Reruns one teeth scenario and reports the checks that actually failed.
 *
 * The runner is kernel-bound by nature (it calls the simulator), so it is injected:
 * keeping it out of this module is what lets the whole promotion gate be compiled
 * under `tsconfig.strict.json`.
 */
export type TeethRunner = (target: TeethTarget) => TeethRunResult | Promise<TeethRunResult>;

/** Resolves a `teeth.controls[].scenario` reference to the file it names. */
export type ScenarioLocator = (reference: string) => TeethTarget | null;

/** One rerun, recorded in the receipt so evidence names what was actually read. */
export interface TeethRerun {
  readonly reference: string;
  readonly caseName: string | null;
  readonly verdict: string;
  readonly failedChecks: readonly string[];
  /** Digest of the scenario file before the rerun; a rerun is a read. */
  readonly sha256Before: string;
  /** Digest after the rerun. Equal to `sha256Before` or the promotion is refused. */
  readonly sha256After: string;
}

/**
 * Test-only fault injection points.
 *
 * The atomicity contract ("index 失败不得留半状态") is only measurable if the commit
 * sequence can be interrupted at a named step; a hook is used instead of a
 * filesystem trick because a permission-based failure would silently stop failing
 * when the gate runs as root. Delivery surfaces never set this.
 */
export interface PromotionFaults {
  /** Runs after staging, before the candidate is moved into the catalog. */
  readonly beforeFileCommit?: () => void;
  /** Runs after the move, before the rebuilt index is committed. */
  readonly beforeIndexCommit?: () => void;
  /** Runs after both commits, before the read-back verification. */
  readonly beforeVerification?: () => void;
}

/** Everything one promotion needs; every identity is explicit. */
export interface PromotionRequest {
  /** Promotion worktree root: index paths are package-relative to this. */
  readonly packageRoot: string;
  /** Absolute `scenarios/candidates` of the promotion branch. */
  readonly candidatesRoot: string;
  /** Absolute `scenarios/catalog` the candidate is promoted into. */
  readonly catalogRoot: string;
  /** Absolute path of the candidate document. */
  readonly candidatePath: string;
  /** The identity that must own the review comment. */
  readonly reviewer: string;
  /** The identity asking for the promotion; a fresh reviewer may not be this one. */
  readonly requester: string;
  readonly reviewSource: ReviewSource;
  readonly runTeeth: TeethRunner;
  readonly faults?: PromotionFaults | undefined;
}

/** What one promotion did, spelled so a caller never has to re-read the tree. */
export interface PromotionReceipt {
  /** Single: `<family>/<name>`; pack: `<family>/<carrier>`. */
  readonly reference: string;
  /** Every reference the move published (packs publish one per case). */
  readonly caseReferences: readonly string[];
  /** Digest of the exact bytes that moved; identical before and after. */
  readonly sha256: string;
  /** The digest the reviewer bound; equal to `sha256` or nothing moves. */
  readonly reviewSha256: string;
  readonly round: number;
  readonly reviewer: string;
  readonly candidatePath: string;
  readonly catalogPath: string;
  readonly index: { readonly path: string; readonly entries: number };
  readonly teeth: readonly TeethRerun[];
}

export type PromotionResult =
  | { readonly ok: true; readonly receipt: PromotionReceipt }
  | { readonly ok: false; readonly refusal: LifecycleRefusal };

/** The teeth a document declares, per case (a single scenario has exactly one). */
export interface DocumentTeeth {
  readonly caseName: string | null;
  readonly teeth: JsonScenarioTeeth;
}

/** A candidate document after loading: everything the gates need, nothing else. */
export interface CandidateDocument {
  readonly kind: "single" | "pack";
  readonly path: string;
  /** `meta.family`; the catalog directory the document is published under. */
  readonly family: string;
  readonly reference: string;
  readonly caseReferences: readonly string[];
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly reviewRef: JsonScenarioReviewRef;
  readonly teeth: readonly DocumentTeeth[];
  /** Final file name inside the catalog (derived from the document, never the input). */
  readonly fileName: string;
}
