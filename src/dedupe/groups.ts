/**
 * Grouping (ticket #62; contract #43 section 3).
 *
 * Two group keys, both derived and never authored:
 *
 * - the **pack group** `family + carrier + targetSha + args` is the largest unit
 *   contract #43 allows in one pack, so it is the unit a human reviews;
 * - the **mechanism signature** adds the predicate ids and the return/throw shape,
 *   which is what makes two cases "the same kind of incident" without making them
 *   the same case.
 *
 * The keys are spelled once, here, so the report and the candidate rule cannot
 * drift apart: `findings.ts` asks this module for the signature instead of
 * rebuilding it.
 */
import type { DedupeCase, DedupeGroup, DedupeMechanismSignature } from "./types.ts";

/** NUL cannot occur in a kebab selector, a sha256 or a JSON pointer segment. */
const SEP = "\u0000";

interface MutableGroup {
  readonly family: string;
  readonly carrier: string;
  readonly targetSha256: string;
  readonly argsDigest: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly cases: DedupeCase[];
}

export function packGroupKey(entry: DedupeCase): string {
  return [entry.family, entry.carrier, entry.targetSha256, entry.argsDigest].join(SEP);
}

export function mechanismSignatureOf(entry: DedupeCase): DedupeMechanismSignature {
  return {
    family: entry.family,
    carrier: entry.carrier,
    targetSha256: entry.targetSha256,
    argsDigest: entry.argsDigest,
    predicateIds: entry.predicateIds,
    resultShape: entry.resultShape,
  };
}

export function mechanismKey(signature: DedupeMechanismSignature): string {
  return [
    signature.family,
    signature.carrier,
    signature.targetSha256,
    signature.argsDigest,
    signature.predicateIds.join(","),
    signature.resultShape,
  ].join(SEP);
}

function sortedValues<K, V>(groups: Map<K, V>): readonly V[] {
  return [...groups.entries()].sort((left, right) => (String(left[0]) < String(right[0]) ? -1 : 1)).map(([, value]) => value);
}

/** The pack groups, sorted by key so two reports over one tree are diffable. */
export function groupCasesByPack(cases: readonly DedupeCase[]): readonly DedupeGroup[] {
  const groups = new Map<string, MutableGroup>();
  for (const entry of cases) {
    const key = packGroupKey(entry);
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, {
        family: entry.family,
        carrier: entry.carrier,
        targetSha256: entry.targetSha256,
        argsDigest: entry.argsDigest,
        args: entry.args,
        cases: [entry],
      });
      continue;
    }
    existing.cases.push(entry);
  }
  return sortedValues(groups);
}

/** Buckets by a derived key, preserving scan order inside each bucket. */
export function bucketBy(cases: readonly DedupeCase[], keyOf: (entry: DedupeCase) => string): readonly DedupeCase[][] {
  const buckets = new Map<string, DedupeCase[]>();
  for (const entry of cases) {
    const key = keyOf(entry);
    const existing = buckets.get(key);
    if (existing === undefined) buckets.set(key, [entry]);
    else existing.push(entry);
  }
  return sortedValues(buckets);
}
