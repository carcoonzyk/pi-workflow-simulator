/**
 * Shared pure predicates over the run's own evidence (design #6 sections 1 and 4,
 * lane B5 / pi-workflow-simulator#22).
 *
 * The contract these helpers obey is narrow on purpose:
 *
 * - every function is a *query* over {@link CallProjection}. None of them asserts,
 *   throws on a missing launch, returns a verdict, or changes what the kernel did;
 *   a scenario decides what a fact means, the predicate only says what the fact is;
 * - nothing here reads an agent name or a key name to decide a permission. Design
 *   #6 section 4 is explicit: "reviewer" does not mean read-only and "merge" does
 *   not grant a write slot - the scenario declares those facts itself;
 * - time is the kernel's monotonic event number, never wall-clock milliseconds, so
 *   the same table always yields the same answer on every machine.
 *
 * A missing fact is returned as `undefined`/empty rather than raised, because a
 * scenario that reads evidence which is not there must fail its own `assert`
 * (a `failed` check, VIOLATION) instead of throwing a TypeError (`error`,
 * SIMULATION_ERROR) - see `src/scenario/checks.ts`.
 */
import { DEFAULT_OCCURRENCE } from "../contracts/scenario.ts";
import type { CallProjection } from "../contracts/scenario.ts";

/** The `{ key, occurrence }` pair the result table and control steps already use. */
export interface LaunchSelector {
  readonly key: string;
  readonly occurrence?: number;
}

/**
 * All launches in the order the kernel opened them, or the subset a caller names.
 *
 * The projection is already in open order (the kernel appends on `call.opened`);
 * this helper never re-sorts, because "the array order of the result table means
 * nothing" (design #4 section 2) while the open order is a kernel fact.
 */
export function calls(
  list: readonly CallProjection[],
  predicate?: (call: CallProjection) => boolean,
): readonly CallProjection[] {
  return predicate === undefined ? [...list] : list.filter((call) => predicate(call));
}

/** One actual launch by identity, or `undefined` when the run never made it. */
export function launch(list: readonly CallProjection[], selector: LaunchSelector): CallProjection | undefined {
  const occurrence = selector.occurrence ?? DEFAULT_OCCURRENCE;
  return list.find((call) => call.key === selector.key && call.occurrence === occurrence);
}

/** Launches that never settled. They are neither successes nor failures (design #4 section 3). */
export function pending(list: readonly CallProjection[]): readonly CallProjection[] {
  return list.filter((call) => call.outcome === "pending");
}

/** The task text a launch carried, or `undefined` when it carried something else. */
export function taskText(call: CallProjection): string | undefined {
  const task = call.params["task"];
  return typeof task === "string" ? task : undefined;
}

/**
 * True when `earlier` settled strictly before `later` opened - the observable
 * settlement barrier design #6 section 3 asks for. A pending `earlier` settles
 * never, so it can never be before anything.
 */
export function before(earlier: CallProjection, later: CallProjection): boolean {
  return earlier.settledAt !== null && earlier.settledAt < later.openedAt;
}

/**
 * True when the two launch lifetimes intersect in monotonic event sequence.
 *
 * A pending launch has no settlement event, so its interval is still open: it
 * overlaps every launch that opened while it was alive. Touching intervals
 * (`a.settledAt === b.openedAt`) do not overlap - the second launch began when
 * the first had already ended.
 */
export function overlaps(left: CallProjection, right: CallProjection): boolean {
  const leftEnd = left.settledAt ?? Number.POSITIVE_INFINITY;
  const rightEnd = right.settledAt ?? Number.POSITIVE_INFINITY;
  return left.openedAt < rightEnd && right.openedAt < leftEnd;
}

/** True when both launches declared the same, non-empty `cwd`. */
export function sameCwd(left: CallProjection, right: CallProjection): boolean {
  const cwd = left.params["cwd"];
  return typeof cwd === "string" && cwd !== "" && cwd === right.params["cwd"];
}

/**
 * The write paths two declared sets have in common, in `left`'s order.
 *
 * Pure set intersection over scenario-declared paths: it knows nothing about
 * files, worktrees or the real repository, and an empty result means "no declared
 * overlap", not "no conflict" (the caller owns that judgement).
 */
export function sharedWrites(left: readonly string[], right: readonly string[]): readonly string[] {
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
