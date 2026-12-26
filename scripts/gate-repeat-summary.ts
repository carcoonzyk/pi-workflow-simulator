/**
 * The pure half of `npm run gate:repeat` (pi-workflow-simulator#70, invariant 1).
 *
 * A repeat runner is only worth having if "the same input produced the same outcome"
 * is decided by data instead of by a human reading two logs. This module holds that
 * decision, with no child process and no clock in it, so it can be guarded by a test:
 *
 * - `summarize(output)` reads the counts a Node/vitest run prints, and reports `null`
 *   for a count it did not find rather than inventing zero;
 * - `compareRuns(runs)` reports one named mismatch, or nothing.
 *
 * The failure this file refuses to hide: two runs that both print nothing would compare
 * equal and look repeatable. A run with no readable counts is therefore a mismatch, not
 * a pass - "I could not measure it" is never "it agreed".
 */

/** The counts a repeat needs, each `null` when the output does not carry it. */
export interface GateSummary {
  readonly tests: number | null;
  readonly pass: number | null;
  readonly fail: number | null;
}

/** One run's outcome: the process exit plus the counts its log carried. */
export interface GateRun {
  readonly index: number;
  readonly status: number | null;
  readonly summary: GateSummary;
}

export interface RepeatVerdict {
  readonly ok: boolean;
  readonly mismatch: string | null;
}

const EMPTY_SUMMARY: GateSummary = { tests: null, pass: null, fail: null };

const COUNT = /^(?:ℹ|#)\s*(tests|pass|fail)\s+(\d+)\s*$/gmu;
/** vitest's summary line, only used when the node:test counts are absent. */
const VITEST_COUNTS = /Tests\s+(?:(\d+)\s+failed\s*\|\s*)?(?:(\d+)\s+skipped\s*\|\s*)?(\d+)\s+passed/u;

/**
 * Reads the counts from a gate log. Node's spec reporter prints `ℹ tests 979`, the tap
 * reporter prints `# tests 979`; both are accepted, and the last occurrence wins (one
 * gate prints the unit suite and then the toolkit suite).
 */
export function summarize(output: string): GateSummary {
  const counts: { tests: number | null; pass: number | null; fail: number | null } = { ...EMPTY_SUMMARY };
  for (const match of output.matchAll(COUNT)) {
    const name = match[1];
    const value = match[2];
    if (name === undefined || value === undefined) continue;
    const parsed = Number(value);
    if (!Number.isInteger(parsed)) continue;
    if (name === "tests" || name === "pass" || name === "fail") counts[name] = parsed;
  }
  if (counts.tests === null) {
    const vitest = output.match(VITEST_COUNTS);
    if (vitest !== null) {
      const failed = Number(vitest[1] ?? 0);
      const passed = Number(vitest[3] ?? 0);
      counts.tests = passed + failed;
      counts.pass = passed;
      counts.fail = failed;
    }
  }
  return counts;
}

/** `tests 979 / pass 979 / fail 0`, or the honest version with the gaps marked. */
export function formatSummary(summary: GateSummary): string {
  const part = (name: keyof GateSummary): string =>
    summary[name] === null ? `${name} ?` : `${name} ${String(summary[name])}`;
  return `${part("tests")} / ${part("pass")} / ${part("fail")}`;
}

/** Compares the runs, in order, against the first one. */
export function compareRuns(runs: readonly GateRun[]): RepeatVerdict {
  if (!Array.isArray(runs) || runs.length < 2) {
    return { ok: false, mismatch: `gate:repeat needs at least two runs to compare, got ${String(Array.isArray(runs) ? runs.length : typeof runs)}` };
  }
  const first = runs[0];
  if (first === undefined) return { ok: false, mismatch: "gate:repeat has no first run to compare against" };
  if (first.summary.tests === null) {
    return { ok: false, mismatch: "run 1 printed no test counts, so the repeat is unmeasurable (a silent parse failure is not agreement)" };
  }
  if (first.status !== 0) {
    return { ok: false, mismatch: `run 1 exited ${String(first.status)}; a repeat of a red gate proves nothing about determinism` };
  }
  for (const run of runs.slice(1)) {
    if (run.status !== first.status) {
      return { ok: false, mismatch: `run ${String(run.index)} exited ${String(run.status)} but run 1 exited ${String(first.status)}` };
    }
    const drifted = (Object.keys(EMPTY_SUMMARY) as (keyof GateSummary)[]).filter((name) => run.summary[name] !== first.summary[name]);
    if (drifted.length > 0) {
      const describe = (summary: GateSummary): string => drifted.map((name) => `${name} ${String(summary[name])}`).join(", ");
      return {
        ok: false,
        mismatch: `run ${String(run.index)} reported ${describe(run.summary)}; run 1 reported ${describe(first.summary)}`,
      };
    }
  }
  return { ok: true, mismatch: null };
}
