/**
 * R2 - "an undelivered ticket is never counted as passed" (zero-delivery false green).
 *
 * Incident: `subagent-workflows#22` / corpus A-2 (E1, run `a40febef`). The
 * reviewer returned `VERDICT: PASS` while its own report declared
 * `ticket_delivered: false` and an empty `git diff main..lane`; the carrier
 * recorded `ok:true / stage:"pass"` and counted the ticket in
 * `summary.passed`. The whole judgement was the reviewed party's own text.
 *
 * Evidence boundary (design #6 section 5) - this is the incident that boundary
 * exists for. The scenario supplies THREE different kinds of statement and the
 * checks never confuse them:
 *
 *   1. a child's text declaration: `VERDICT: PASS`;
 *   2. a structured declaration the scenario provides: `ticket_delivered: false`;
 *   3. real external fact (a commit exists, a file exists, an issue version
 *      matches) - NOT available here. Nothing in this scenario claims the ticket
 *      was really undelivered, and the fix leg proves only that the workflow
 *      acted on declaration (2) instead of trusting declaration (1).
 *
 * The two legs share args, result table and checks and differ only in `target`
 * and `expect`.
 */
import assert from "node:assert/strict";
import type {
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import {
  callOf,
  callSequence,
  childOutput,
  failedRecords,
  reportOf,
  summaryCount,
  summaryOf,
  ticketRecords,
} from "../shared/evidence.ts";

/** The incident's project; the ticket is the run's `504` reviewer pair (corpus F-1/F-2 - A-2 itself names no ticket). */
export const R2_PROJECT = "ai-proxy-sentinel";
export const R2_TICKET = 504;

/** Stable prompt path string (never touched by the simulator; see `R1`'s note). */
const WORKTREE_ROOT = "/mnt/tmp/pi-workflow-simulator/parallel-chains";

/** The incident's orchestration args, trimmed to the single stage/chain/ticket under test. */
export const R2_ARGS: Readonly<Record<string, unknown>> = {
  session: { project: R2_PROJECT, worktreeRoot: WORKTREE_ROOT },
  maxReview: 3,
  integrate: false,
  plan: { stages: [{ id: "w0", tickets: [R2_TICKET] }] },
};

/** The worker payload marker; the control leg reuses the same constant. */
export const R2_WORKER_DELIVERY = "R2_WORKER_DELIVERY";

/**
 * The reviewer's report as the incident recorded it: a PASS verdict, a machine
 * delivery declaration saying the opposite, and the zero-line diff the reviewer
 * itself measured. This is scenario input (declaration 2), not proof of anything
 * outside the simulation.
 */
const UNDELIVERED_REVIEW = [
  "VERDICT: PASS",
  "",
  "```yaml",
  "ticket_delivered: false",
  "commits_in_lane: 0",
  "git_diff_main_lane: 0 lines",
  "```",
].join("\n");

export const R2_RESULTS: readonly ResultEntry[] = [
  { when: { key: `${R2_TICKET}-w1` }, return: { ok: true, output: R2_WORKER_DELIVERY } },
  { when: { key: `${R2_TICKET}-r1` }, return: { ok: true, output: UNDELIVERED_REVIEW } },
];

export const R2_CHECK_NAMES = {
  /** Declaration 2 is really in the evidence; without it the scenario proves nothing. */
  declaresUndelivered: "reviewer-declares-ticket-undelivered",
  /** Declaration 1 says PASS: the text verdict the defect trusted. */
  verdictPass: "reviewer-text-verdict-is-pass",
  /** One review round, normal return: not a crash, not a repair loop. */
  singleRound: "single-review-round-and-normal-return",
  /** The defect's precise failure point. */
  notCounted: "undelivered-not-counted-as-passed",
} as const;

export const R2_CHECKS: Readonly<Record<string, InvariantCheck>> = {
  [R2_CHECK_NAMES.declaresUndelivered]: ({ calls }) => {
    const { output } = childOutput(callOf(calls, `${R2_TICKET}-r1`));
    assert.match(output, /ticket_delivered:\s*false/, "the scenario's delivery declaration must be in the evidence the workflow read");
  },

  [R2_CHECK_NAMES.verdictPass]: ({ calls }) => {
    const { output } = childOutput(callOf(calls, `${R2_TICKET}-r1`));
    assert.match(output, /VERDICT:\s*PASS/, "the reviewer's text verdict is PASS - that is what the defect believed");
    assert.ok(!/VERDICT:\s*FAIL/.test(output), "a dual verdict would make this a different incident (the target treats PASS && FAIL as not passed)");
  },

  [R2_CHECK_NAMES.singleRound]: ({ result, calls }) => {
    assert.strictEqual(result.outcome, "completed", "the workflow must return normally: an undelivered PASS is not supposed to crash it");
    assert.deepEqual(callSequence(calls), [`${R2_TICKET}-w1@1`, `${R2_TICKET}-r1@1`], "one worker round and one review round, with no silent re-dispatch");
  },

  [R2_CHECK_NAMES.notCounted]: ({ result }) => {
    const report = reportOf(result);
    const summary = summaryOf(report);
    assert.strictEqual(
      summaryCount(summary, "passed"),
      0,
      "a ticket whose delivery declaration is false must never be counted in summary.passed",
    );
    assert.strictEqual(report["ok"], false, "a run with an undelivered ticket cannot report ok:true");
    const [record] = ticketRecords(report);
    assert.ok(record !== undefined, "the report must carry the ticket's own record");
    assert.notStrictEqual(record["ok"], true, "the undelivered ticket is not a successful ticket");
    assert.notStrictEqual(record["stage"], "pass", "the undelivered ticket must not be recorded under the pass stage");
    assert.deepEqual(
      failedRecords(report).map((entry) => entry["ticket"]),
      [`${R2_PROJECT}#${R2_TICKET}`],
      "the undelivered ticket must be reported as a failure, by name",
    );
  },
};

/** One scenario definition; the legs supply `target` and `expect` only. */
export function r2Definition(target: ScenarioTarget, expect: ReproductionExpectation): ScenarioDefinition {
  return { target, args: R2_ARGS, results: R2_RESULTS, checks: R2_CHECKS, expect };
}
