/**
 * The three conclusions (ticket #62; contract #43 sections 3-4).
 *
 * Order matters here, because the conclusions are **not** interchangeable:
 *
 * 1. `exact-duplicate` - one `exactCaseDigest`. Strongest claim: identical
 *    behaviour after canonicalization, so a human may pick one.
 * 2. `reference-conflict` - two entries claim one logical identity. Hard error:
 *    the catalog index could not publish both.
 * 3. `mechanism-candidate` - same pack group *and* same predicate ids *and* same
 *    return/throw shape, but different behaviour. Weakest claim: "these look like
 *    the same mechanism and could live in one pack as separate cases".
 *
 * A case set that is already an exact duplicate is never also reported as a
 * candidate: a report that says both would invite a human to "merge" cases that
 * are already identical, which is a different action. Nothing here merges, deletes
 * or rewrites anything - `action` is `human-merge-review` or `hard-error`.
 */
import { bucketBy, mechanismKey, mechanismSignatureOf } from "./groups.ts";
import type {
  DedupeCase,
  DedupeFinding,
  DedupeFindingKind,
  ExactDuplicateFinding,
  MechanismCandidateFinding,
  ReferenceConflictFinding,
} from "./types.ts";

/** Contract order (#43 lists them exactly this way); also the report's sort order. */
const KIND_ORDER: Readonly<Record<DedupeFindingKind, number>> = {
  "exact-duplicate": 0,
  "reference-conflict": 1,
  "mechanism-candidate": 2,
};

function exactDuplicates(cases: readonly DedupeCase[]): readonly ExactDuplicateFinding[] {
  return bucketBy(cases, (entry) => entry.digest)
    .filter((bucket) => bucket.length >= 2)
    .map((bucket) => {
      const digest = (bucket[0] as DedupeCase).digest;
      return {
        kind: "exact-duplicate" as const,
        action: "human-merge-review" as const,
        fingerprint: `exact-duplicate:${digest}`,
        digest,
        cases: bucket,
      };
    });
}

/**
 * One conflict per logical identity.
 *
 * `path-and-case` and `reference` are one finding, not two: when a symlink aliases
 * one realpath the reference is *also* duplicated, and reporting the same
 * underlying collision twice would inflate the census. The discriminator says
 * which repair applies - stop publishing the alias, or rename one document.
 */
function referenceConflicts(cases: readonly DedupeCase[]): readonly ReferenceConflictFinding[] {
  return bucketBy(cases, (entry) => entry.reference)
    .filter((bucket) => bucket.length >= 2)
    .map((bucket) => {
      const reference = (bucket[0] as DedupeCase).reference;
      const oneFile = new Set(bucket.map((entry) => entry.file)).size === 1;
      return {
        kind: "reference-conflict" as const,
        action: "hard-error" as const,
        fingerprint: `reference-conflict:${reference}`,
        conflict: oneFile ? ("path-and-case" as const) : ("reference" as const),
        reference,
        cases: bucket,
      };
    });
}

function mechanismCandidates(cases: readonly DedupeCase[]): readonly MechanismCandidateFinding[] {
  return bucketBy(cases, (entry) => mechanismKey(mechanismSignatureOf(entry)))
    .filter((bucket) => bucket.length >= 2)
    .filter((bucket) => new Set(bucket.map((entry) => entry.digest)).size >= 2)
    .map((bucket) => {
      const signature = mechanismSignatureOf(bucket[0] as DedupeCase);
      return {
        kind: "mechanism-candidate" as const,
        action: "human-merge-review" as const,
        fingerprint: `mechanism-candidate:${mechanismKey(signature)}`,
        signature,
        cases: bucket,
      };
    });
}

function compareFindings(left: DedupeFinding, right: DedupeFinding): number {
  const byKind = KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
  if (byKind !== 0) return byKind;
  if (left.fingerprint === right.fingerprint) return 0;
  return left.fingerprint < right.fingerprint ? -1 : 1;
}

/** Every conclusion the tree supports, in contract order. */
export function classifyCases(cases: readonly DedupeCase[]): readonly DedupeFinding[] {
  return [...exactDuplicates(cases), ...referenceConflicts(cases), ...mechanismCandidates(cases)].sort(compareFindings);
}
