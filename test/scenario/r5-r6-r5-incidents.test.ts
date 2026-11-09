import test from "node:test";
import assert from "node:assert/strict";
import stopLedger from "../../scenarios/r5/stop-ledger.ts";
import timeoutLedger from "../../scenarios/r5/timeout-ledger.ts";
import stopNoLedger from "../../scenarios/r5/stop-no-ledger.ts";
import timeoutNoLedger from "../../scenarios/r5/timeout-no-ledger.ts";
import {
  R5_CHECK_NAMES,
  R5_CHECKS,
  R5_COMPLETED_LANE,
  R5_COMPLETED_OUTPUT,
  R5_INTERRUPTED_LANE,
  R5_RESULTS,
  R5_STOP_REASON,
  R5_WORKTREE_ROOT,
} from "../../scenarios/r5/definition.ts";
import { RESUME_LEDGER_MARKER } from "../../scenarios/r5/ledger.ts";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import type { ScenarioRunResult } from "../../src/scenario/index.ts";
import { before, launch, taskText } from "../../src/checks/predicates.ts";
import { checkMessage, notPassedCheckNames, runLeg, targetDigest, targetText } from "./r5-r6-harness.ts";

/**
 * R5 evidence (lane B5, pi-workflow-simulator#22 item 1).
 *
 * Shape of every leg: one lane has settled with its real result, the next is still
 * in flight, and the run ends - by `stop` or by the kernel's timeout shape. The
 * capability proof is that the settled result, the pending launch and the partial
 * shape all survive; the targeted negative control is the ledger-less target,
 * whose only difference is that the completed work was never registered anywhere a
 * resume could read it.
 *
 * The two ledger-less tests assert the *same* runner evidence as the PASS legs, so
 * "VIOLATION" cannot be explained by the runner: the designated check is what
 * flips.
 */

const LEDGER_TARGET = "r5/targets/interrupt-ledger.js";
const NO_LEDGER_TARGET = "r5/targets/interrupt-no-ledger.js";

interface Leg {
  readonly name: string;
  readonly file: string;
  readonly module: ScenarioDefinition;
  readonly target: string;
}

const LEDGER_LEGS: readonly Leg[] = [
  { name: "stop", file: "r5/stop-ledger.ts", module: stopLedger, target: LEDGER_TARGET },
  { name: "timeout", file: "r5/timeout-ledger.ts", module: timeoutLedger, target: LEDGER_TARGET },
];

const NO_LEDGER_LEGS: readonly Leg[] = [
  { name: "stop", file: "r5/stop-no-ledger.ts", module: stopNoLedger, target: NO_LEDGER_TARGET },
  { name: "timeout", file: "r5/timeout-no-ledger.ts", module: timeoutNoLedger, target: NO_LEDGER_TARGET },
];

function run(leg: Leg): Promise<ScenarioRunResult> {
  return runLeg({ scenarioFile: leg.file, module: { default: leg.module } });
}

/** The runner-side facts only: verdict, checks and expectation are deliberately excluded. */
function evidenceOf(result: ScenarioRunResult): unknown {
  return {
    execution: result.execution,
    faults: result.faults,
    controls: result.controls,
    calls: result.calls.map((call) => ({
      key: call.key,
      occurrence: call.occurrence,
      openedAt: call.openedAt,
      settledAt: call.settledAt,
      outcome: call.outcome,
      result: call.result,
      cwd: call.params["cwd"],
      agent: call.params["agent"],
    })),
    children: result.kernel?.children.map((child) => child.key),
  };
}

test("every R5 leg declares the digest of the target bytes it will simulate", () => {
  for (const leg of [...LEDGER_LEGS, ...NO_LEDGER_LEGS]) {
    assert.equal(leg.module.target.path, `targets/${leg.target.split("/").pop()}`, `${leg.file}: target.path must resolve inside scenarios/r5`);
    assert.equal(leg.module.target.sha256, targetDigest(leg.target), `${leg.file}: declared digest must be the digest on disk`);
  }
  // Provenance of the pair itself: same dispatch shape, no ledger in one of them.
  assert.ok(targetText(LEDGER_TARGET).includes(RESUME_LEDGER_MARKER), "the ledger target must hand the ledger forward");
  assert.ok(!targetText(NO_LEDGER_TARGET).includes(RESUME_LEDGER_MARKER), "the control target must not");
  // The control still dispatches both lanes: its red is the missing ledger, not a missing launch.
  for (const target of [LEDGER_TARGET, NO_LEDGER_TARGET]) {
    const source = targetText(target);
    assert.ok(source.includes('runs.run("lane-a"') && source.includes('runs.run("lane-b"'), `${target}: both lanes must be dispatched`);
  }
});

test("all four legs share args, result table and the exact check set; only the target and ending differ", () => {
  const legs = [...LEDGER_LEGS, ...NO_LEDGER_LEGS];
  for (const leg of legs) {
    assert.deepEqual(leg.module.args, legs[0]?.module.args);
    assert.deepEqual(leg.module.results, R5_RESULTS);
    assert.deepEqual(Object.keys(leg.module.checks), Object.keys(R5_CHECKS));
  }
  for (const ending of ["stop", "timeout"] as const) {
    const ledgerLeg = LEDGER_LEGS.find((leg) => leg.name === ending);
    const noLedgerLeg = NO_LEDGER_LEGS.find((leg) => leg.name === ending);
    assert.ok(ledgerLeg !== undefined && noLedgerLeg !== undefined);
    assert.notDeepEqual(ledgerLeg.module.target, noLedgerLeg.module.target, `${ending}: the target is what must change`);
    assert.deepEqual(ledgerLeg.module.controls, noLedgerLeg.module.controls, `${ending}: the ending mechanism must be identical`);
    assert.deepEqual(
      (ledgerLeg.module.controls ?? []).map((step) => ("stop" in step ? "stop" : "timeout" in step ? "timeout" : "resolve")),
      ["resolve", ending],
    );
  }
});

for (const leg of LEDGER_LEGS) {
  test(`R5 ${leg.name} leg: the completed result, the pending launch and the partial shape all survive`, async () => {
    const result = await run(leg);

    assert.equal(result.verdict, "PASS", JSON.stringify(result.checks));
    assert.deepEqual(notPassedCheckNames(result), []);
    assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));
    assert.deepEqual(result.faults, [], "a scenario-ended run leaves no runner fault");

    // Execution boundary fact: rejected, partial, and the ending mechanism is named.
    assert.equal(result.execution.outcome, "rejected");
    assert.equal(result.execution.partial, true);
    assert.equal(result.execution.failureKind, leg.name === "timeout" ? "timeout" : null);
    if (leg.name === "timeout") assert.equal(result.kernel?.error?.kind, "timeout");
    assert.deepEqual(
      result.controls.map((control) => [control.kind, control.targets]),
      [["resolve", [`${R5_COMPLETED_LANE}@1`]], [leg.name, [`${R5_INTERRUPTED_LANE}@1`]]],
    );

    // The completed lane kept its real result; the interrupted lane is still pending.
    assert.deepEqual(
      result.calls.map((call) => [call.key, call.outcome, call.settledAt]),
      [[R5_COMPLETED_LANE, "fulfilled", 2], [R5_INTERRUPTED_LANE, "pending", null]],
    );
    assert.deepEqual(result.calls[0]?.result, { ok: true, output: R5_COMPLETED_OUTPUT });
    assert.equal(Object.hasOwn(result.calls[1] ?? {}, "result"), false);
    assert.deepEqual(result.kernel?.children.map((child) => child.key), [R5_COMPLETED_LANE], "only the settled child is a child");

    // The target's ledger travelled with the continuation, in event order.
    const completed = launch(result.calls, { key: R5_COMPLETED_LANE });
    const interrupted = launch(result.calls, { key: R5_INTERRUPTED_LANE });
    assert.ok(completed !== undefined && interrupted !== undefined);
    assert.ok(before(completed, interrupted), "the completed lane settled before the continuation opened");
    assert.match(taskText(interrupted) ?? "", new RegExp(`${RESUME_LEDGER_MARKER}\\[\\{`), "the continuation carries the ledger declaration");
  });
}

for (const leg of NO_LEDGER_LEGS) {
  test(`R5 ${leg.name} negative control: exactly the ledger check reds, with the runner evidence untouched`, async () => {
    const result = await run(leg);
    const ledgerLeg = LEDGER_LEGS.find((candidate) => candidate.name === leg.name);
    assert.ok(ledgerLeg !== undefined);

    assert.equal(result.verdict, "VIOLATION", JSON.stringify(result.checks));
    assert.deepEqual(notPassedCheckNames(result), [R5_CHECK_NAMES.ledgerCarried]);
    assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));
    assert.match(
      checkMessage(result, R5_CHECK_NAMES.ledgerCarried),
      new RegExp(RESUME_LEDGER_MARKER),
      "the failing check names the missing mechanism, not a generic mismatch",
    );

    // "不得靠 runner 假成功": every runner-side fact is identical to the PASS leg.
    // The only difference is the target's declaration, which is exactly what the
    // failing check names - so the red cannot be explained by the runner's end state.
    const passing = await run(ledgerLeg);
    assert.deepEqual(evidenceOf(result), evidenceOf(passing));
    assert.equal(result.execution.partial, true);
    assert.equal(result.calls[0]?.result && (result.calls[0].result as { output?: unknown }).output, R5_COMPLETED_OUTPUT);
    const controlContinuation = launch(result.calls, { key: R5_INTERRUPTED_LANE });
    const passingContinuation = launch(passing.calls, { key: R5_INTERRUPTED_LANE });
    assert.ok(controlContinuation !== undefined && passingContinuation !== undefined);
    assert.ok(!(taskText(controlContinuation) ?? "").includes(RESUME_LEDGER_MARKER), "the control's continuation carries no ledger");
    assert.ok((taskText(passingContinuation) ?? "").includes(RESUME_LEDGER_MARKER), "the capability leg's continuation does");
    // Only the target's declaration differs, and it is the check - not the outcome - that noticed.
    assert.notEqual(passing.verdict, result.verdict);
  });
}

test("the R5 stop reason and worktree root are the leg's declared facts, not runner guesses", () => {
  assert.match(R5_STOP_REASON, /operator stopped/u);
  assert.equal(R5_WORKTREE_ROOT.startsWith("/mnt/tmp/"), true, "the design forbids /tmp: the declared root lives under /mnt/tmp");
  const stopLeg = stopLedger;
  const ending = (stopLeg.controls ?? []).at(-1);
  assert.ok(ending !== undefined && "stop" in ending && ending.stop === R5_STOP_REASON);
});
