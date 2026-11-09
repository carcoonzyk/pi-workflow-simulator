/**
 * E2E outcomes (pi-workflow-simulator#23 item 1; design #4 section 4, #6 section 2).
 *
 * The claim under test is that the *execution boundary* and the *verdict* are two
 * different facts. A target that returns `{ ok: false }`, a target that throws and a
 * target ended by a scenario timeout are all legitimate shapes; none of them is a
 * VIOLATION unless a scenario check says so. Every leg here expects `PASS`, which is
 * only possible if the verdict really is composed from the checks.
 *
 * The legs differ only in `target`, the result table / control step and the check
 * set, so a leg cannot flip because of an unrelated difference.
 */
import assert from "node:assert/strict";
import type {
  ControlStep,
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../../src/contracts/scenario.ts";
import { isRecord } from "../../../src/contracts/primitives.ts";
import { launch } from "../../../src/checks/predicates.ts";

export type OutcomeCase = "ok-false" | "throws" | "timeout";

/** The child payload the table answers; checks name it so an empty result cannot pass. */
export const OUTCOME_TARGET_OUTPUT = "E2E_OUTCOME_DELIVERED";

/** The workflow's own failure text; it must survive verbatim into the evidence. */
export const OK_FALSE_ERROR = "child reported a business failure";

export const OUTCOME_ARGS: Readonly<Record<string, unknown>> = { ticket: 23 };

export const OUTCOME_CHECK_NAMES = {
  childLaunched: "the-workflow-really-launched-its-child",
  okFalseCompleted: "ok-false-return-is-a-completed-run",
  thrownRejected: "a-thrown-target-keeps-its-rejection-shape",
  timeoutRejected: "a-scenario-timeout-keeps-the-rejected-run-shape",
  timeoutPending: "the-timed-out-launch-stays-pending",
} as const;

export function outcomeResults(ending: OutcomeCase): readonly ResultEntry[] {
  // A throwing target never launches; every other leg launches once.
  if (ending === "throws") return [];
  return [{ when: { key: "lane-a" }, return: { ok: true, output: OUTCOME_TARGET_OUTPUT } }];
}

/** Only the timeout leg owns a control step; it ends the run through the kernel's timeout path. */
export function outcomeControls(ending: OutcomeCase): readonly ControlStep[] {
  return ending === "timeout" ? [{ afterStarted: [{ key: "lane-a" }], timeout: true }] : [];
}

const childLaunched: InvariantCheck = ({ calls }) => {
  const child = launch(calls, { key: "lane-a" });
  assert.ok(
    child !== undefined,
    `the workflow did not launch lane-a; the run recorded ${JSON.stringify(calls.map((call) => `${call.key}@${call.occurrence}`))}`,
  );
  assert.equal(child.outcome, "fulfilled", "the child really answered; the endpoint below is what the check judges");
};

const okFalseCompleted: InvariantCheck = ({ result }) => {
  assert.equal(result.outcome, "completed", "returning { ok: false } is a completed run: the boundary is not the verdict");
  const value = result.value;
  assert.ok(isRecord(value), `the target returned no record, saw ${typeof value}`);
  assert.equal(value["ok"], false, "the workflow's own failure flag is preserved");
  assert.equal(value["error"], OK_FALSE_ERROR, "the workflow's failure text is preserved verbatim");
  assert.equal(Object.hasOwn(result, "error"), false, "a completed run has no public rejection");
};

const thrownRejected: InvariantCheck = ({ result }) => {
  assert.equal(result.outcome, "rejected", "a throwing script is a rejected run");
  assert.ok(result.error !== undefined, "the public rejection carries the thrown error");
  assert.match(result.error.message, /the workflow rejected the change/u);
  assert.equal(Object.hasOwn(result, "value"), false, "a rejected run has no return value");
};

const timeoutRejected: InvariantCheck = ({ result }) => {
  assert.equal(result.outcome, "rejected", "a scenario timeout ends the run as rejected, not as the runner's own fault");
  assert.ok(result.error !== undefined, "the timeout keeps the kernel's failure shape");
  assert.match(result.error.message, /Scenario timeout fired by controls\[0\]/u);
};

const timeoutPending: InvariantCheck = ({ calls }) => {
  const child = launch(calls, { key: "lane-a" });
  assert.ok(child !== undefined, "the timed-out run must still record the launch it was waiting on");
  assert.equal(child.outcome, "pending", "a timeout never invents a child settlement");
  assert.equal(child.settledAt, null, "pending means no settlement event");
  assert.equal(Object.hasOwn(child, "result"), false, "a pending launch carries no result");
};

const CHECKS: Readonly<Record<OutcomeCase, Readonly<Record<string, InvariantCheck>>>> = {
  "ok-false": {
    [OUTCOME_CHECK_NAMES.childLaunched]: childLaunched,
    [OUTCOME_CHECK_NAMES.okFalseCompleted]: okFalseCompleted,
  },
  throws: { [OUTCOME_CHECK_NAMES.thrownRejected]: thrownRejected },
  timeout: {
    [OUTCOME_CHECK_NAMES.timeoutRejected]: timeoutRejected,
    [OUTCOME_CHECK_NAMES.timeoutPending]: timeoutPending,
  },
};

/** One scenario definition; the legs supply the target and the expectation only. */
export function outcomeDefinition(
  target: ScenarioTarget,
  ending: OutcomeCase,
  expect: ReproductionExpectation,
): ScenarioDefinition {
  return {
    target,
    args: OUTCOME_ARGS,
    results: outcomeResults(ending),
    controls: outcomeControls(ending),
    checks: CHECKS[ending],
    expect,
  };
}
