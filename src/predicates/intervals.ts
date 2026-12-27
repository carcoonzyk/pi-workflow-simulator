/**
 * Settlement, overlap and path primitives the registry's own predicates need
 * (pi-workflow-simulator#39 Q7: `launch.before`, `writes.no_overlap`).
 *
 * Why these are stated here instead of imported from `src/checks/predicates.ts`:
 * that module is the *scenario-side* predicate bank, and its own consumer census
 * (`test/checks/predicates-census.test.ts`, lane B5) pins the claim "the shared
 * predicates stay a scenario/checks concern: no src/ or bin/ consumer may hide
 * outside the declared domain". A production consumer would silently invalidate
 * that claim, so the registry restates the four facts #39 actually decided -
 * half-open lifetimes, pending = still open, same declared cwd, declared path
 * intersection - and keeps the census' claim true.
 *
 * The duplication is deliberate and narrow. Converging the two (the scenario bank
 * delegating *to* this module) is a cross-domain decision for the integration
 * ticket, not something this lane may do to `src/checks/predicates.ts`.
 */
import type { CallProjection } from "../contracts/scenario.ts";

/**
 * True when `earlier` settled strictly before `later` opened.
 *
 * A pending launch settles never, so it can never be before anything - the
 * observable settlement barrier `launch.before` reports on.
 */
export function settledBefore(earlier: CallProjection, later: CallProjection): boolean {
  return earlier.settledAt !== null && earlier.settledAt < later.openedAt;
}

/**
 * True when the two launch lifetimes intersect in monotonic event order.
 *
 * A pending launch has no settlement event, so its interval is still open and it
 * overlaps everything that opened while it was alive. Touching intervals
 * (`left.settledAt === right.openedAt`) do not overlap: the second launch began
 * when the first had already ended.
 */
export function lifetimesOverlap(left: CallProjection, right: CallProjection): boolean {
  const leftEnd = left.settledAt ?? Number.POSITIVE_INFINITY;
  const rightEnd = right.settledAt ?? Number.POSITIVE_INFINITY;
  return left.openedAt < rightEnd && right.openedAt < leftEnd;
}

/** True when both launches declared the same, non-empty `cwd` (a lexical fact). */
export function declaredSameCwd(left: CallProjection, right: CallProjection): boolean {
  const cwd = left.params["cwd"];
  return typeof cwd === "string" && cwd !== "" && cwd === right.params["cwd"];
}

/**
 * The declared write paths two participant write sets have in common, in
 * `left`'s order and without repeats.
 *
 * Pure set intersection over scenario-declared paths: it knows nothing about
 * files, worktrees or the real repository, and an empty result means "no declared
 * overlap", not "no conflict".
 */
export function sharedPaths(left: readonly string[], right: readonly string[]): readonly string[] {
  const rightSet = new Set(right);
  const seen = new Set<string>();
  const shared: string[] = [];
  for (const path of left) {
    if (!rightSet.has(path) || seen.has(path)) continue;
    seen.add(path);
    shared.push(path);
  }
  return shared;
}
