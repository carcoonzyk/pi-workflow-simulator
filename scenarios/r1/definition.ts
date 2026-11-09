/**
 * R1 - "a retry must carry the current worker output" (retry loses context).
 *
 * Incident: `subagent-workflows#21` / corpus C-1 (E1 + E2). `parallel-chains`
 * grades a ticket in a worker -> reviewer loop, and on a FAIL it re-launches the
 * worker with the failing review and then re-launches the reviewer. The reviewer
 * spec drops the worker result: `reviewSpec` calls `reviewerTask(t, round && null)`,
 * so `reviewerTask`'s own `clip(w && w.output, 5000)` always receives `null` and
 * the "worker 上轮交付" section is empty on every round. In the real run
 * (`475-r2`) the retry reviewer therefore re-audited from zero - "换了 key 却派
 * 了同样的活" (corpus C-2).
 *
 * This module owns the *scenario*: original args, the result table, and the four
 * named checks both legs run. The legs differ in nothing but `target`
 * (defect = the frozen `dist/parallel-chains.js`; fix = the documented three-line
 * counterfactual in `../fixtures/parallel-chains/patches.ts`), which is what makes
 * "only the named check flips" a real property of the target instead of a
 * property of two different scenarios.
 *
 * Evidence boundary (design #6 section 5): every fact asserted here is a
 * *declaration the target itself made* - the prompt text it handed a child, or the
 * report it returned. Nothing here claims a real subagent ran, a commit exists, or
 * the ticket was truly delivered.
 */
import assert from "node:assert/strict";
import type {
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, sectionBody, summaryCount, summaryOf, taskOf, ticketRecords } from "../shared/evidence.ts";

/** The incident's project and ticket (`475-r2` / `475-r2-t1` in corpus C-1). */
export const R1_PROJECT = "ai-proxy-sentinel";
export const R1_TICKET = 475;

/**
 * A stable worktree root string. The target only interpolates it into a prompt -
 * the simulator never reads or writes this path - and pinning it keeps the
 * recorded task text byte-reproducible across runs (design #6 section 1: real
 * order comes from event numbers, not from a machine-specific path).
 */
const WORKTREE_ROOT = "/mnt/tmp/pi-workflow-simulator/parallel-chains";

/** The incident's orchestration args, trimmed to the single stage/chain/ticket under test. */
export const R1_ARGS: Readonly<Record<string, unknown>> = {
  session: { project: R1_PROJECT, worktreeRoot: WORKTREE_ROOT },
  maxReview: 3,
  // The integration tail is a different incident (A-1/A-3/A-4); R1 is the grade loop.
  integrate: false,
  plan: { stages: [{ id: "w0", tickets: [R1_TICKET] }] },
};

/**
 * Distinctive payload markers. The checks name these, so a stale copy cannot
 * pass, and the test reads the same constants instead of re-spelling them.
 */
export const R1_PAYLOAD = {
  roundOne: "R1_WORKER_ROUND_1_DELIVERY",
  priorReviewFinding: "R1_PRIOR_REVIEW_FINDING",
  roundTwo: "R1_WORKER_ROUND_2_DELIVERY",
} as const;

/**
 * The result table: round 1 fails review, round 2 passes, exactly as the
 * incident's loop did. Entries are matched by `key + occurrence` only - the array
 * order carries no scheduling meaning (design #3 section 1).
 */
export const R1_RESULTS: readonly ResultEntry[] = [
  { when: { key: `${R1_TICKET}-w1` }, return: { ok: true, output: R1_PAYLOAD.roundOne } },
  { when: { key: `${R1_TICKET}-r1` }, return: { ok: true, output: `VERDICT: FAIL\nfinding: ${R1_PAYLOAD.priorReviewFinding}` } },
  { when: { key: `${R1_TICKET}-w2` }, return: { ok: true, output: R1_PAYLOAD.roundTwo } },
  { when: { key: `${R1_TICKET}-r2` }, return: { ok: true, output: "VERDICT: PASS" } },
];

/** The four check names; the defect leg may fail exactly one of them. */
export const R1_CHECK_NAMES = {
  /** The workflow's own report says the retried ticket passed (the false green's shape). */
  reportedPass: "public-result-reports-retried-ticket-passed",
  /** One serial loop: worker, review, worker, review - each starting after the previous settled. */
  callOrder: "review-loop-is-one-serial-call-chain",
  /** The retry *worker* did receive the failing review: the context loss is reviewer-side only. */
  workerContext: "retry-worker-carries-prior-failing-review",
  /** The defect's precise failure point. */
  reviewerContext: "retry-carries-current-worker-output",
} as const;

export const R1_CHECKS: Readonly<Record<string, InvariantCheck>> = {
  [R1_CHECK_NAMES.reportedPass]: ({ result }) => {
    assert.strictEqual(result.outcome, "completed", "the workflow must return normally; a crash would reproduce a different incident");
    const report = reportOf(result);
    assert.strictEqual(report["ok"], true, "the defect workflow reports ok:true - that false green is what this scenario measures");
    const summary = summaryOf(report);
    assert.strictEqual(summaryCount(summary, "attempted"), 1);
    assert.strictEqual(summaryCount(summary, "passed"), 1);
    const [record] = ticketRecords(report);
    assert.ok(record !== undefined, "the report must carry the ticket's own record");
    assert.strictEqual(record["ticket"], `${R1_PROJECT}#${R1_TICKET}`);
    assert.strictEqual(record["stage"], "pass");
    assert.strictEqual(record["rounds"], 2, "the ticket must have taken a second round: without a retry there is no retry-context question");
  },

  [R1_CHECK_NAMES.callOrder]: ({ calls }) => {
    assert.deepEqual(callSequence(calls), [
      `${R1_TICKET}-w1@1`,
      `${R1_TICKET}-r1@1`,
      `${R1_TICKET}-w2@1`,
      `${R1_TICKET}-r2@1`,
    ]);
    // The loop is serial by construction; this is a positive control that the
    // evidence really has a strict settlement barrier (event numbers, not a clock).
    const order = ["w1", "r1", "w2", "r2"].map((suffix) => callOf(calls, `${R1_TICKET}-${suffix}`));
    for (const [index, call] of order.entries()) {
      const next = order[index + 1];
      if (next === undefined) continue;
      assert.notStrictEqual(call.settledAt, null, `${call.key} must have settled before the next launch`);
      assert.ok(call.settledAt !== null && call.settledAt < next.openedAt, `${next.key} must start only after ${call.key} settled`);
    }
  },

  [R1_CHECK_NAMES.workerContext]: ({ calls }) => {
    const task = taskOf(callOf(calls, `${R1_TICKET}-w2`));
    assert.match(task, /第 2 轮/, "the retry worker must be told which round it is");
    assert.match(task, new RegExp(R1_PAYLOAD.priorReviewFinding), "the retry worker must receive the failing review verbatim");
  },

  [R1_CHECK_NAMES.reviewerContext]: ({ calls }) => {
    const task = taskOf(callOf(calls, `${R1_TICKET}-r2`));
    const delivered = sectionBody(task, "--- worker 上轮交付 ---");
    assert.match(
      task,
      new RegExp(R1_PAYLOAD.roundTwo),
      `the retry reviewer must receive the delivery it is reviewing (the current worker output ${R1_PAYLOAD.roundTwo}); the target handed it ${JSON.stringify(delivered)}`,
    );
  },
};

/**
 * One scenario definition; the two legs supply `target` and `expect` and share
 * everything else, so a check can only flip because the target changed.
 */
export function r1Definition(target: ScenarioTarget, expect: ReproductionExpectation): ScenarioDefinition {
  return { target, args: R1_ARGS, results: R1_RESULTS, checks: R1_CHECKS, expect };
}
