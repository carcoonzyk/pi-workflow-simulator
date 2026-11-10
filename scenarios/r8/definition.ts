/**
 * R8 - "the review loop must terminate on its own" (subagent-workflows#19).
 *
 * Incident: `parallel-chains`'s `reviewerTask()` states a budget in prose ("只做 1
 * 处原子变异反证", "不要重复 worker 的全量门禁") but nothing executes it. In run
 * `a40febef` four of eight reviewer children produced no usable verdict; `475-r2`
 * ran `scripts/test.sh daily <x>` twelve times and looped `cp ... .orig` twenty
 * times for 60 wall-clock minutes before the host killed it - and the ticket's
 * first acceptance item was never judged. "The reviewer never stopped" is worse
 * than "the reviewer judged wrong", because "no verdict" is indistinguishable from
 * failure to the carrier.
 *
 * Two halves, asserted separately (as #19 requires):
 *
 * 1. **the prompt** carries the four executable elements (commit existence check,
 *    command cap, verdict-at-the-deadline, `LIE:` slot) - measured on the text the
 *    target actually hands a child;
 * 2. **the loop** is bounded - sustained FAIL stops at N rounds with a
 *    `ROUNDS_EXHAUSTED` verdict and per-round evidence, and a first-round PASS
 *    costs exactly one round.
 *
 * Evidence boundary: (a) the frozen `parallel-chains` target is the real artefact
 * and its reviewer prompt is what production ships; (b) the bounded/unbounded
 * targets under `targets/` are **authored mechanism counterparts**, not verbatim
 * replays - the original has no cap to freeze. Every asserted fact is what the
 * target itself returned or handed a child; nothing here claims a real subagent
 * ran or that the wall clock was ever involved.
 */
import assert from "node:assert/strict";
import type {
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import { callOf, reportOf, taskOf } from "../shared/evidence.ts";

/** The plan the frozen carrier grades: one stage, one ticket (keys `1-w1` / `1-r1`). */
export const R8_PROJECT = "proj";
export const R8_WORKTREE_ROOT = "/mnt/tmp/pi-workflow-simulator/pcs";
export const R8_ARGS: Readonly<Record<string, unknown>> = {
  session: { project: R8_PROJECT, worktreeRoot: R8_WORKTREE_ROOT },
  maxReview: 1,
  integrate: false,
  plan: { stages: [{ id: "w0", tickets: [1] }] },
};

/** The authored counterpart's args: a cap of three rounds. */
export const R8_BOUNDED_ARGS: Readonly<Record<string, unknown>> = {
  ticket: "bounded",
  cwd: R8_WORKTREE_ROOT,
  task: "R8 施工任务：本场景只读 target 自己的循环与报告，不派真实子代理。",
  maxRounds: 3,
};

/** The four elements #19 names, each with the literal this evidence grades. */
export const R8_PROMPT_ELEMENTS: readonly { readonly id: string; readonly pattern: RegExp }[] = [
  { id: "commit-existence", pattern: /git cat-file -e/ },
  { id: "command-cap", pattern: /最多\s*2\s*次/ },
  { id: "verdict-at-deadline", pattern: /到点必判/ },
  { id: "lie-slot", pattern: /LIE:/ },
];

/** Review texts the tables hand back. */
export const R8_REVIEWS = {
  fail: "VERDICT: FAIL",
  pass: "VERDICT: PASS",
} as const;

/** Keys of the frozen carrier's grade loop (ticket `proj#1` → tail `1`). */
const CARRIER_KEYS = { worker: "1-w1", reviewer: "1-r1" } as const;

export const R8_CHECK_NAMES = {
  /** The #19 acceptance: the prompt must carry all four elements. */
  prompt: "review-prompt-carries-executable-budget",
  /** Structural: the carrier really did launch one worker and one reviewer. */
  carrierRound: "one-review-round-is-what-the-table-says",
  /** Structural: the unfinished round is recorded, not dropped. */
  carrierRecord: "failed-round-is-recorded",
  /** The bounded counterpart stops at its cap and says so. */
  cap: "rounds-stop-at-the-cap",
  /** Every round keeps its own evidence. */
  evidence: "every-round-is-evidenced",
  /** A first-round PASS must not burn extra rounds. */
  passCost: "pass-only-costs-one-round",
} as const;

/**
 * The prompt half, run by every leg: it reads the text the target handed the
 * **reviewer**, and names every missing element at once (a single red check with
 * a precise message, because the ledger's rule is one red check per defect leg).
 */
export const promptCheck: InvariantCheck = ({ calls }) => {
  const reviewer = calls.find((call) => /-r\d+(@|$)/.test(call.key));
  assert.ok(reviewer !== undefined, "the run must launch a reviewer to have a prompt to judge");
  const task = taskOf(reviewer);
  const missing = R8_PROMPT_ELEMENTS.filter((element) => !element.pattern.test(task)).map((element) => element.id);
  assert.deepEqual(
    missing,
    [],
    "the reviewer prompt must carry every executable element " +
      JSON.stringify(R8_PROMPT_ELEMENTS.map((element) => element.id)) +
      "; missing: " +
      JSON.stringify(missing),
  );
};

/** The frozen carrier's two structural facts. */
export const carrierRoundCheck: InvariantCheck = ({ result, calls }) => {
  assert.deepEqual(calls.map((call) => call.key), [CARRIER_KEYS.worker, CARRIER_KEYS.reviewer], "one worker, then one reviewer");
  const report = reportOf(result);
  const stages = report["stages"] as readonly { results?: readonly unknown[] }[];
  assert.ok(Array.isArray(stages) && stages.length === 1, "the report carries the single stage");
  const results = stages[0]?.results ?? [];
  assert.strictEqual(results.length, 1, "the single ticket has one record");
  assert.strictEqual((results[0] as { rounds?: unknown }).rounds, 1, "the ticket was graded exactly once (maxReview: 1)");
};

export const carrierRecordCheck: InvariantCheck = ({ result }) => {
  const report = reportOf(result);
  const stages = report["stages"] as readonly { results?: readonly unknown[] }[];
  const record = (stages[0]?.results ?? [])[0] as { ok?: unknown; stage?: unknown; review?: unknown } | undefined;
  assert.ok(record !== undefined, "the ticket record must exist");
  assert.strictEqual(record.ok, false, "a FAIL review is not a pass");
  assert.strictEqual(record.stage, "review", "the carrier stops at the review stage");
  assert.match(String(record.review), /VERDICT: FAIL/, "the failing review text is kept in the record");
};

/** Rounds are capped and the exhaustion is a verdict, never a silent pass. */
export const capCheck: InvariantCheck = ({ result }) => {
  const report = reportOf(result);
  assert.strictEqual(report["ok"], false, "exhaustion is not a pass");
  assert.strictEqual(report["verdict"], "ROUNDS_EXHAUSTED", "the termination has its own name");
  assert.strictEqual(report["rounds"], 3, "the loop stopped at the declared cap");
  assert.match(String(report["lastFail"]), /VERDICT: FAIL/, "the last failing review is kept verbatim");
};

/** Six launches, alternating worker/reviewer; each round keeps its own review. */
export const evidenceCheck: InvariantCheck = ({ result, calls }) => {
  const report = reportOf(result);
  const evidence = report["evidence"] as readonly { round?: unknown; passed?: unknown; review?: unknown }[];
  assert.ok(Array.isArray(evidence) && evidence.length === 3, "one evidence record per round");
  assert.deepEqual(evidence.map((entry) => entry.round), [1, 2, 3], "rounds are numbered from one");
  assert.deepEqual(evidence.map((entry) => entry.passed), [false, false, false], "no round passed");
  for (const entry of evidence) assert.match(String(entry.review), /VERDICT: FAIL/, "each round keeps the review it got");
  assert.deepEqual(
    calls.map((call) => call.key),
    ["bounded-w1", "bounded-r1", "bounded-w2", "bounded-r2", "bounded-w3", "bounded-r3"],
    "the launches are the cap, not more",
  );
};

/** A PASS on round one costs exactly one round: no speculative extra launches. */
export const passCostCheck: InvariantCheck = ({ result, calls }) => {
  const report = reportOf(result);
  assert.strictEqual(report["ok"], true, "a first-round PASS is a pass");
  assert.strictEqual(report["verdict"], "PASS");
  assert.strictEqual(report["rounds"], 1, "no extra round is burned after a pass");
  assert.deepEqual(calls.map((call) => call.key), ["bounded-w1", "bounded-r1"], "exactly one worker and one reviewer");
};

/** Builds a definition from a check set; the legs differ only in target/table/checks. */
export function r8Definition(input: {
  readonly target: ScenarioTarget;
  readonly args: Readonly<Record<string, unknown>>;
  readonly results: readonly ResultEntry[];
  readonly checks: Readonly<Record<string, InvariantCheck>>;
  readonly expect: ReproductionExpectation;
}): ScenarioDefinition {
  return { target: input.target, args: input.args, results: input.results, checks: input.checks, expect: input.expect };
}

/** `8`-free helper: the carrier's reviewer task text, for the test-side element probes. */
export function reviewerTaskOf(calls: Parameters<InvariantCheck>[0]["calls"]): string {
  return taskOf(callOf(calls, CARRIER_KEYS.reviewer));
}
