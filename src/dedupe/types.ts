/**
 * Read-only duplicate analysis types (ticket #62; contract #43 sections 3-4).
 *
 * The report is *data*, not prose: every conclusion has a closed `kind`, a stable
 * `fingerprint`, and the complete case records it is about, so a downstream
 * consumer can group, diff or render it without parsing English. Three - and only
 * three - conclusions exist, because contract #43 fixed that vocabulary:
 *
 * - `exact-duplicate`: two cases with one `exactCaseDigest`;
 * - `reference-conflict`: two entries claiming one logical identity (a hard error);
 * - `mechanism-candidate`: same family/carrier/targetSha/args *and* same predicate
 *   ids *and* same return/throw shape, but not identical behaviour - a human may
 *   decide they belong in one pack as separate cases.
 *
 * `mechanism-candidate` is deliberately not `exact-duplicate`: looking alike is not
 * being the same case, and no conclusion here authorizes deleting or merging a
 * file. The analysis never writes: a report that could move bytes would make its
 * own evidence unreliable.
 */
import type { ValidationIssue } from "../scenario/json/issues.ts";
import type { JsonScenarioSourceKind } from "../scenario/json/types.ts";

/** Version of the *report* document; it moves only when this shape changes. */
export const DEDUPE_REPORT_VERSION = 1;
export type DedupeReportVersion = typeof DEDUPE_REPORT_VERSION;

/** Which document kind a case came from (.scenario.json vs .pack.json). */
export type DedupeDocumentKind = "single" | "pack";

/**
 * One analyzed case, with every fact a human needs to judge a merge.
 *
 * `digest` is the contract #43 exact case digest as the compile layer computed it -
 * this module never canonicalizes on its own, because a second canonicalizer would
 * be a second answer to "are these the same case?".
 */
export interface DedupeCase {
  /** realpath of the file the case was read from (symlink spellings collapse). */
  readonly file: string;
  readonly sourceKind: JsonScenarioSourceKind;
  /** Effective reference: `<family>/<name>` or `<family>/<carrier>--<case>`. */
  readonly reference: string;
  readonly family: string;
  readonly carrier: string;
  /** Pack case name; null for a single scenario. */
  readonly caseName: string | null;
  readonly targetPath: string;
  readonly targetSha256: string;
  /** sha256 of the canonical `args`: the grouping key part, cheap to compare. */
  readonly argsDigest: string;
  /** The authored `args` verbatim, so a group is readable without a second read. */
  readonly args: Readonly<Record<string, unknown>>;
  /** Sorted predicate ids the checks use; part of the mechanism signature. */
  readonly predicateIds: readonly string[];
  /** `key@occurrence=return|throw` per selector, sorted: the failure shape. */
  readonly resultShape: string;
  /** Contract #43 section 3 digest, computed by `src/scenario/compile`. */
  readonly digest: string;
}

/**
 * A file (or one case of a pack) the scan could not analyze.
 *
 * Refusals are data: the code, the message and the JSON pointer come from the
 * loader's own vocabulary, so "unreadable" here means the same thing as it does in
 * `validate`. A broken sibling never hides the cases that did compile.
 */
export interface DedupeRefusal {
  /** Absolute path as walked; the loader's refusal already names the exact stage. */
  readonly file: string;
  readonly kind: DedupeDocumentKind;
  readonly caseName: string | null;
  /** Index inside `cases` for a pack case; null when the refusal is document-wide. */
  readonly caseIndex: number | null;
  readonly issues: readonly ValidationIssue[];
}

/**
 * The grouping contract #43 section 3 defines: only same family + carrier +
 * targetSha + args may live in one pack, so that tuple is the unit a human reviews.
 */
export interface DedupeGroup {
  readonly family: string;
  readonly carrier: string;
  readonly targetSha256: string;
  readonly argsDigest: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly cases: readonly DedupeCase[];
}

/** The sharper signature `mechanism-candidate` groups on (contract #43 Q5). */
export interface DedupeMechanismSignature {
  readonly family: string;
  readonly carrier: string;
  readonly targetSha256: string;
  readonly argsDigest: string;
  readonly predicateIds: readonly string[];
  readonly resultShape: string;
}

interface DedupeFindingBase {
  /** Stable identity of this finding; the same tree always yields the same value. */
  readonly fingerprint: string;
  /** The participating cases, complete: the finding is readable on its own. */
  readonly cases: readonly DedupeCase[];
}

/** Two cases whose behaviour is byte-identical after canonicalization. */
export interface ExactDuplicateFinding extends DedupeFindingBase {
  readonly kind: "exact-duplicate";
  /** Only a human may merge or delete; the report has no write path at all. */
  readonly action: "human-merge-review";
  readonly digest: string;
}

/** Two entries claiming one logical identity; contract #43 makes this a hard error. */
export interface ReferenceConflictFinding extends DedupeFindingBase {
  readonly kind: "reference-conflict";
  readonly action: "hard-error";
  /**
   * `reference`: different files claim one reference;
   * `path-and-case`: one realpath was reached twice (alias), so the index would
   * publish the same document twice.
   */
  readonly conflict: "reference" | "path-and-case";
  readonly reference: string;
}

/** Same mechanism, different behaviour: a merge *candidate*, never a conclusion. */
export interface MechanismCandidateFinding extends DedupeFindingBase {
  readonly kind: "mechanism-candidate";
  readonly action: "human-merge-review";
  readonly signature: DedupeMechanismSignature;
}

export type DedupeFinding = ExactDuplicateFinding | ReferenceConflictFinding | MechanismCandidateFinding;
export type DedupeFindingKind = DedupeFinding["kind"];

/** What the walk actually measured; a report over zero files is visibly empty. */
export interface DedupeScanSummary {
  readonly files: number;
  readonly cases: number;
}

export interface DedupeReport {
  readonly reportVersion: DedupeReportVersion;
  /** realpath of the analyzed directory. */
  readonly root: string;
  readonly scanned: DedupeScanSummary;
  /** Every analyzed case, in scan order (file, then case index). */
  readonly cases: readonly DedupeCase[];
  /** family/carrier/targetSha/args groups, sorted by key. */
  readonly groups: readonly DedupeGroup[];
  /** Sorted by kind (contract order), then fingerprint. */
  readonly findings: readonly DedupeFinding[];
  readonly refusals: readonly DedupeRefusal[];
}

/**
 * The analysis either ran or the directory could not be read at all.
 *
 * A per-file problem is a *refusal*, not this status: one unreadable scenario must
 * not blind the report to the rest of the tree.
 */
export type DedupeAnalysis =
  | { readonly status: "analyzed"; readonly report: DedupeReport }
  | { readonly status: "unreadable"; readonly issues: readonly ValidationIssue[] };
