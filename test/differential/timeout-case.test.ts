import test from "node:test";
import assert from "node:assert/strict";
import { compareLegs, settleOrder } from "./harness.ts";
import { referenceLeg, simulationLeg } from "./legs.ts";

/**
 * The timeout leg of the differential (pi-workflow-simulator#14, review W-3).
 *
 * Design #4 section 6 asks the minimal set to cover "timeout/abort". The abort
 * half is case 4 of `five-cases.test.ts` (an observable settle event aborts the
 * run); this file is the other half: a launch nobody ever settles, ended by the
 * kernel watchdog. It lives in its own file because `five-cases.test.ts` is the
 * pinned design-section-6 set - folding a sixth case into it would make the file
 * name the wrong claim.
 *
 * Both legs run the same `runWorkflowScript` under the *same* `timeoutMs`,
 * so "the same kernel, only another launch source" also holds on the termination
 * path: a pending promise is a pending promise whether it was produced by plain
 * code or by table data, and neither leg may turn the trigger into a child
 * failure, a success, or a settled call.
 */
const SCRIPT = `const result = await runs.run("a", { agent: "worker", task: "never settles" });
return result.output;`;

/**
 * Fast enough for the suite, slow enough that the kernel's worker has launched:
 * `deadlock.test.ts` uses 500ms for the single-leg version of this case, so 600ms
 * is the same order with a little more headroom (two legs, each under load). A
 * budget smaller than worker startup would make the trigger fire before the
 * launch is recorded - a flaky red for a reason this case is not about.
 */
const WATCHDOG_MS = 600;

test("6. a launch that never settles trips the same watchdog in both legs", async () => {
	// The reference leg answers "still running" in plain code; the table leg says
	// the same thing as data (`completion: "pending"`). Neither settles by itself.
	const reference = referenceLeg(() => ({ status: "pending" }));
	const { leg: simulation, table } = simulationLeg([
		{ when: { key: "a" }, return: { ok: true, output: "never" }, completion: "pending" },
	]);

	const { reference: refRun, simulation: simRun } = await compareLegs({
		name: "watchdog timeout",
		script: SCRIPT,
		reference,
		simulation,
		timeoutMs: WATCHDOG_MS,
	});

	for (const [label, run] of [["reference", refRun], ["simulation", simRun]] as const) {
		// A trigger is the runner's own fault (design #4 section 3), not a scenario
		// timeout: `errorKind: "timeout"` only ever comes from `options.timeoutMs`.
		assert.equal(run.outcome, "simulation-error", `${label}: the watchdog is a runner fault`);
		assert.equal(run.error?.kind, "timeout", label);
		assert.ok(
			(run.error?.message ?? "").includes(`Workflow script timed out after ${WATCHDOG_MS}ms`),
			`${label}: the budget that fired is the one both legs were given`,
		);
		assert.equal(run.value, undefined, `${label}: a trigger is not a value`);
		// The evidence survives the trigger: the call is still pending, not settled.
		assert.deepEqual(
			run.calls.map((call) => [call.key, call.occurrence, call.outcome, call.settledAt ?? null]),
			[["a", 1, "pending", null]],
			`${label}: the watchdog must not rewrite the pending launch`,
		);
		assert.equal(run.trace.some((event) => event.kind === "call.settled"), false, label);
		assert.deepEqual(settleOrder(run), [], label);
		assert.deepEqual(run.children, [], `${label}: a pending call is not a child result`);
		assert.deepEqual(run.unsupported, [], `${label}: waiting is not an unmodelled capability`);
	}

	// Both legs were asked exactly once, and the table entry was consumed by the
	// launch: a timeout must not look like "the scenario never asked".
	assert.deepEqual(simulation.launches(), ["a"], "the result table saw the same single launch as the programmable leg");
	assert.deepEqual(table.consumed(), ["a@1"]);
	assert.deepEqual(table.waiting(), [], "a pending entry is not waiting for a completion step: it never settles");
	table.assertFullyConsumed();
});
