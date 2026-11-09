/**
 * R5 - "an interrupted run keeps what completed, and a workflow with no ledger
 * cannot resume" (design #6 section 3, incident D-3 / corpus R5).
 *
 * Incident: the outer `timeoutMs` silently truncated a two-ticket run; the third
 * ticket was in flight and the two completed commits were registered nowhere
 * machine-readable (`648e29d`/`69c7c09` were only findable by a human reading the
 * worktrees). INV-9 states the missing capability: a timeout/failure must return a
 * structured ledger of what already completed.
 *
 * The scenario splits the capability into the two facts a run can actually prove:
 *
 * 1. **the runner keeps the evidence** - one lane settled with its real result, the
 *    other is still pending, and the run is partial (design #4 section 3). This is
 *    what the abort must never rewrite.
 * 2. **the target keeps its own ledger** - after an abort the target has no return
 *    value (the kernel rejects the script), so the only place a resume could read
 *    the completed work is a declaration the target handed forward *before* the
 *    abort. The checked fact is that declaration, carried in the still-in-flight
 *    lane's task.
 *
 * The end of the run is chosen by a control step: `stop` (AbortSignal path) or
 * `timeout` (the kernel's own timeout failure shape). Every leg shares the result
 * table and the checks; the ledger-less legs use the second target, so exactly one
 * named check flips and the verdict cannot come from the runner's own end state.
 *
 * Evidence boundary (design #6 section 5): the ledger is a *scenario-provided
 * structured declaration* - lane ids and child outputs. Nothing here claims a real
 * commit exists or that a real session was resumed.
 */
import assert from "node:assert/strict";
import type {
  ControlStep,
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import { isRecord } from "../../src/contracts/primitives.ts";
import { before, calls, launch, pending, taskText } from "../../src/checks/predicates.ts";
import { readResumeLedger, RESUME_LEDGER_MARKER } from "./ledger.ts";

/** The lane that settles before the interruption and the lane left in flight. */
export const R5_COMPLETED_LANE = "lane-a";
export const R5_INTERRUPTED_LANE = "lane-b";

/** Stable worktree root string; the target only interpolates it into prompts. */
export const R5_WORKTREE_ROOT = "/mnt/tmp/pi-workflow-simulator/parallel-chains";

/** The completed lane's payload: the check names it, so a stale or empty result cannot pass. */
export const R5_COMPLETED_OUTPUT = "R5_LANE_A_DELIVERED_COMMIT";

export const R5_STOP_REASON = "operator stopped the run after the completed lane was handed forward";

/** The incident's orchestration args, trimmed to the single worktree under test. */
export const R5_ARGS: Readonly<Record<string, unknown>> = {
  session: { project: "ai-proxy-sentinel", worktreeRoot: R5_WORKTREE_ROOT },
};

/** Entries are matched by key + occurrence only; array order carries no meaning. */
export const R5_RESULTS: readonly ResultEntry[] = [
  { when: { key: R5_COMPLETED_LANE }, return: { ok: true, output: R5_COMPLETED_OUTPUT } },
  { when: { key: R5_INTERRUPTED_LANE }, return: { ok: true, output: "R5_LANE_B_NEVER_REACHED" } },
];

export type R5Ending = "stop" | "timeout";

/**
 * `lane-a` resolves as soon as it opens (it is controlled, so it never completes on
 * its own); `lane-b` is controlled by the ending step, which is why it stays
 * pending when the run ends.
 */
export function r5Controls(ending: R5Ending): readonly ControlStep[] {
  const resolve: ControlStep = { afterStarted: [{ key: R5_COMPLETED_LANE }], resolve: { key: R5_COMPLETED_LANE } };
  const end: ControlStep =
    ending === "stop"
      ? { afterStarted: [{ key: R5_INTERRUPTED_LANE }], stop: R5_STOP_REASON }
      : { afterStarted: [{ key: R5_INTERRUPTED_LANE }], timeout: true };
  return [resolve, end];
}

export const R5_CHECK_NAMES = {
  /** The settled lane's real result survives the interruption. */
  completedSurvives: "completed-lane-result-survives-interruption",
  /** The unsettled lane stays pending: not upgraded to success, not downgraded to failure. */
  pendingStaysPending: "interrupted-lane-stays-pending",
  /** The run itself is partial: settled and pending work coexist, in that order. */
  partialShape: "settled-and-pending-work-coexist",
  /** The target handed the completed work forward as a machine-readable ledger. */
  ledgerCarried: "continuation-carries-completed-ledger",
  /** The runner does not report an aborted run as a completed one. */
  notFakeSuccess: "interrupted-run-does-not-report-success",
} as const;

export const R5_CHECKS: Readonly<Record<string, InvariantCheck>> = {
  [R5_CHECK_NAMES.completedSurvives]: ({ calls: evidence }) => {
    const completed = launch(evidence, { key: R5_COMPLETED_LANE });
    assert.ok(
      completed !== undefined,
      `no actual launch for ${R5_COMPLETED_LANE}; the run recorded ${JSON.stringify(evidence.map((call) => `${call.key}@${call.occurrence}`))}`,
    );
    assert.equal(completed.outcome, "fulfilled", "the completed lane must keep its settlement, not be rewritten into a failure");
    assert.ok(completed.settledAt !== null, "a fulfilled launch has a settlement event");
    assert.ok(completed.settledAt > completed.openedAt, "the settlement event comes after the launch event");
    assert.ok(isRecord(completed.result), `the settled launch must keep its real child result, saw ${typeof completed.result}`);
    assert.equal(completed.result["output"], R5_COMPLETED_OUTPUT, "the completed result is preserved verbatim");
  },

  [R5_CHECK_NAMES.pendingStaysPending]: ({ calls: evidence }) => {
    const interrupted = launch(evidence, { key: R5_INTERRUPTED_LANE });
    assert.ok(interrupted !== undefined, `no actual launch for ${R5_INTERRUPTED_LANE}; the interruption happened before it was dispatched`);
    assert.equal(interrupted.outcome, "pending", "the interrupted lane never settled, so its outcome stays pending");
    assert.equal(interrupted.settledAt, null, "pending means no settlement event - neither success nor failure");
    assert.equal(Object.hasOwn(interrupted, "result"), false, "a pending launch carries no result; inventing one would fake a settlement");
  },

  [R5_CHECK_NAMES.partialShape]: ({ calls: evidence }) => {
    const settled = calls(evidence, (call) => call.outcome !== "pending");
    const waiting = pending(evidence);
    assert.equal(settled.length, 1, `exactly one launch settled before the interruption, saw ${settled.length}`);
    assert.equal(waiting.length, 1, `exactly one launch was still in flight, saw ${waiting.length}`);
    const [completed] = settled;
    const [interrupted] = waiting;
    assert.ok(completed !== undefined && interrupted !== undefined);
    assert.equal(completed.key, R5_COMPLETED_LANE);
    assert.equal(interrupted.key, R5_INTERRUPTED_LANE);
    assert.ok(
      before(completed, interrupted),
      "the completed lane settled before the interrupted lane opened; without that barrier a ledger could not have carried the result",
    );
  },

  [R5_CHECK_NAMES.ledgerCarried]: ({ calls: evidence }) => {
    const interrupted = launch(evidence, { key: R5_INTERRUPTED_LANE });
    assert.ok(interrupted !== undefined, `no actual launch for ${R5_INTERRUPTED_LANE}`);
    const task = taskText(interrupted);
    assert.ok(task !== undefined, `the interrupted launch carried no task text, saw ${typeof interrupted.params["task"]}`);
    const ledger = readResumeLedger(task);
    assert.ok(
      ledger !== undefined,
      `the continuation carried no ${RESUME_LEDGER_MARKER}<json> declaration. After an abort the target has no return value, so this is the only place a resume could read what already completed`,
    );
    assert.equal(ledger.length, 1, `the ledger must name exactly the one completed lane, saw ${ledger.length} entries`);
    const [entry] = ledger;
    assert.ok(entry !== undefined);
    assert.equal(entry["lane"], R5_COMPLETED_LANE, "the ledger names the lane that actually completed");
    assert.equal(entry["ok"], true);
    assert.equal(entry["output"], R5_COMPLETED_OUTPUT, "the ledger carries the completed result itself, not just a lane name");
  },

  [R5_CHECK_NAMES.notFakeSuccess]: ({ result }) => {
    assert.notEqual(result.outcome, "completed", "an interrupted run is not a completed run");
    assert.equal(result.outcome, "rejected", "the kernel's rejection is the public execution outcome");
    assert.ok(result.error !== undefined, "the public rejection shape is preserved for the report");
    assert.equal(
      Object.hasOwn(result, "value"),
      false,
      "an aborted run has no return value; fabricating one would be the runner faking success",
    );
  },
};

/**
 * One scenario definition; the legs supply `target`, the ending mechanism and the
 * expectation. Args, result table and checks are shared, so a check can only flip
 * because the target or the ending changed.
 */
export function r5Definition(target: ScenarioTarget, ending: R5Ending, expect: ReproductionExpectation): ScenarioDefinition {
  return {
    target,
    args: R5_ARGS,
    results: R5_RESULTS,
    controls: r5Controls(ending),
    checks: R5_CHECKS,
    expect,
  };
}
