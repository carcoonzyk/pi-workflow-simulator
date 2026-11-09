/**
 * R3 - "an upstream truncation must not spend a business round" (B-1 / B-2).
 *
 * Incident: `subagent-workflows#20` (run `a40febef`), corpus section 2.2. Two
 * provider truncations on ticket `440` were recorded as substantive review FAILs
 * and ate the ticket's `maxReview:3`, while the code side was green.
 *
 * The module owns the *scenario*: the incident's args, the injected fault, the
 * per-leg continuation, and the four named checks both legs run. What differs
 * between the legs is the target (frozen `dist/parallel-chains.js` vs the
 * documented `INFRA_RE` patch) and the table entries that describe the launch the
 * target actually makes next - a business round 2 in the defect, an infra
 * re-dispatch in the fix. Nothing else is allowed to differ, and the test says so.
 *
 * Evidence boundary (design #6 section 5): every fact asserted here is one the
 * target itself published - its own report, or the task text it handed a child.
 * Nothing claims that a provider really truncated, or that the code side was green.
 */
import assert from "node:assert/strict";
import type {
  CallProjection,
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import { callOf, reportOf, summaryCount, summaryOf, taskOf, ticketRecords } from "../shared/evidence.ts";

/** The incident's project and ticket (corpus B-1: sub-runs `440-r2` / `440-r3`). */
export const R3_PROJECT = "ai-proxy-sentinel";
export const R3_TICKET = 440;

/** Run id of the interrupted child. `lane()` only takes the resume branch when `w.runId` exists. */
export const R3_RUN_ID = "run-a40febef-440-r2";

/** The incident's error text, verbatim (it matches neither `truncated` nor `no finish event`). */
export const R3_TRUNCATION_ERROR = "Upstream response was truncated before completion (no finish event)";

/** The already-covered class, from the same run (B-2: `475-r2` -> `timed out` -> re-dispatched). */
export const R3_TIMEOUT_ERROR = "Subagent timed out after 3600000ms";

/**
 * A stable worktree root string. The target only interpolates it into a prompt -
 * the simulator never reads or writes this path - and pinning it keeps the
 * recorded task text byte-reproducible across runs.
 */
const WORKTREE_ROOT = "/mnt/tmp/pi-workflow-simulator/parallel-chains";

/** The incident's orchestration args, trimmed to the single stage/chain/ticket under test. */
export const R3_ARGS: Readonly<Record<string, unknown>> = {
  session: { project: R3_PROJECT, worktreeRoot: WORKTREE_ROOT },
  maxReview: 3,
  // R3's failure point is the grade loop, not the integration tail (that is A-1/A-3).
  integrate: false,
  plan: { stages: [{ id: "w0", tickets: [R3_TICKET] }] },
};

/** The injected infrastructure fault: a real `{ ok: false, runId, error }` child result. */
export function r3Fault(error: string): ResultEntry {
  return { when: { key: `${R3_TICKET}-w1` }, return: { ok: false, runId: R3_RUN_ID, error } };
}

/**
 * What each target does *after* the interrupted first launch. This is the only
 * place the two legs' tables diverge, because it is the behaviour under test:
 *
 * - `business`: the fault was read as a ticket failure, so `lane()` spends round 2
 *   (`440-w2`) and reviews it (`440-r2`);
 * - `infra`: the fault wrote to `isInfra()`, so `lane()` re-dispatches the *same*
 *   round against the interrupted run id (`resume-440-r1`) and reviews round 1.
 */
export const R3_CONTINUATION: Readonly<Record<"business" | "infra", readonly ResultEntry[]>> = {
  business: [
    { when: { key: `${R3_TICKET}-w2` }, return: { ok: true, output: "R3_WORKER_ROUND_2_DELIVERY" } },
    { when: { key: `${R3_TICKET}-r2` }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  infra: [
    { when: { key: `resume-${R3_TICKET}-r1` }, return: { ok: true, output: "R3_RESUMED_WORKER_DELIVERY" } },
    { when: { key: `${R3_TICKET}-r1` }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
};

/** The four check names; the defect leg may fail exactly one of them. */
export const R3_CHECK_NAMES = {
  /** The ticket ends up passing in both legs: the defect is a budget leak, not a crash. */
  reportedPass: "public-result-reports-ticket-passed",
  /** The failure was not swallowed: a follow-up launch happened after the interrupted one settled. */
  notSwallowed: "interrupted-launch-is-followed-by-a-redispatch",
  /** Recovery stays one serial chain, whatever it was called. */
  serial: "recovery-stays-serial",
  /** The defect's precise failure point (design #6 section 3, R3 row). */
  budget: "infra-failure-does-not-consume-a-business-round",
} as const;

/** The child record of one launch, narrowed by assertion (a shape mismatch is a failed check). */
function childRecord(call: CallProjection): Record<string, unknown> {
  const value = call.result;
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export const R3_CHECKS: Readonly<Record<string, InvariantCheck>> = {
  [R3_CHECK_NAMES.reportedPass]: ({ result }) => {
    assert.strictEqual(result.outcome, "completed", "the workflow must return normally; a crash would reproduce a different incident");
    const report = reportOf(result);
    assert.strictEqual(report["ok"], true, "the ticket ends up delivered in both legs - that is what makes the budget leak invisible");
    const summary = summaryOf(report);
    assert.strictEqual(summaryCount(summary, "attempted"), 1);
    assert.strictEqual(summaryCount(summary, "passed"), 1);
    const [record] = ticketRecords(report);
    assert.ok(record !== undefined, "the report must carry the ticket's own record");
    assert.strictEqual(record["ticket"], `${R3_PROJECT}#${R3_TICKET}`);
    assert.strictEqual(record["stage"], "pass");
  },

  [R3_CHECK_NAMES.notSwallowed]: ({ calls }) => {
    assert.ok(calls.length >= 2, `the interrupted launch must be followed by something, saw ${JSON.stringify(calls.map((call) => call.key))}`);
    const [first, second] = calls;
    assert.ok(first !== undefined && second !== undefined, "two launches must be projected");
    assert.strictEqual(first.outcome, "fulfilled", "the child returned { ok: false }, it did not reject: the recovery question only exists for a returned failure");
    assert.notStrictEqual(first.settledAt, null, "the interrupted launch must have settled before the recovery");
    assert.ok(first.settledAt !== null && first.settledAt < second.openedAt, "the recovery must start after the interruption settled (event numbers, not a clock)");
  },

  [R3_CHECK_NAMES.serial]: ({ calls }) => {
    for (const [index, call] of calls.entries()) {
      const next = calls[index + 1];
      if (next === undefined) continue;
      assert.notStrictEqual(call.settledAt, null, `${call.key} must have settled before ${next.key} started`);
      assert.ok(call.settledAt !== null && call.settledAt < next.openedAt, `${next.key} must start only after ${call.key} settled`);
    }
  },

  [R3_CHECK_NAMES.budget]: ({ result, calls }) => {
    // 1. The precise failure point: the fault was read as a ticket failure, so the
    //    next launch is *business round 2* instead of a re-dispatch.
    const businessRetry = calls.filter((call) => call.key === `${R3_TICKET}-w2`);
    assert.strictEqual(
      businessRetry.length,
      0,
      `the infrastructure fault ${JSON.stringify(R3_TRUNCATION_ERROR)} spent business round 2: ${R3_TICKET}-w2 was launched. ` +
        "isInfra() is the only gate that says 'this was not the ticket', so a missing signature turns an environment fault into a quality verdict.",
    );

    // 2. ...and the workflow's own accounting agrees: still round 1.
    const [record] = ticketRecords(reportOf(result));
    assert.ok(record !== undefined, "the report must carry the ticket's own record");
    assert.strictEqual(record["rounds"], 1, "a fault that is not the ticket's fault must leave the review round where it was");

    // 3. The re-dispatch is the resume path, not a fresh task: same round, same run,
    //    and the real error text is carried over (context is why infra != business).
    const redispatch = callOf(calls, `resume-${R3_TICKET}-r1`);
    assert.strictEqual(redispatch.params["resume"], R3_RUN_ID, "the re-dispatch must resume the interrupted run id");
    const faultText = childRecord(callOf(calls, `${R3_TICKET}-w1`))["error"];
    assert.strictEqual(typeof faultText, "string", "the interrupted child returned no error text");
    assert.ok(
      taskOf(redispatch).includes(faultText as string),
      "the re-dispatch task must quote the real error text it is recovering from",
    );
  },
};

/** One scenario definition; the legs supply `target`, the continuation and `expect`. */
export function r3Definition(input: {
  readonly target: ScenarioTarget;
  readonly fault: string;
  readonly continuation: keyof typeof R3_CONTINUATION;
  readonly expect: ReproductionExpectation;
}): ScenarioDefinition {
  return {
    target: input.target,
    args: R3_ARGS,
    results: [r3Fault(input.fault), ...R3_CONTINUATION[input.continuation]],
    checks: R3_CHECKS,
    expect: input.expect,
  };
}
