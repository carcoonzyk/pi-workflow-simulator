import test from "node:test";
import assert from "node:assert/strict";
import { childResult } from "../support/programmable-launch.ts";
import { compareLegs, flush, projectRun, settleOrder, until } from "./harness.ts";
import { gatedReferenceLeg, nonLaunchingReference, referenceLeg, simulationLeg } from "./legs.ts";


/**
 * The five differential cases design #4 section 6 requires
 * (pi-workflow-simulator#14 item 3). Each case runs ONE workflow script twice:
 * the reference leg answers from plain programmable code, the simulation leg
 * answers from a static result table. `compareLegs` requires every observable
 * fact to be identical: launch and completion order, raw calls and params,
 * fulfilment versus `ok:false`/`throw`, reuse, serialization, `failureKind`,
 * partial results and the pending set.
 */

test("1. runs.all keeps input order while both legs keep the real completion order", async () => {
	const script = `const results = await runs.all([
	{ key: "a", agent: "worker", task: "first" },
	{ key: "b", agent: "worker", task: "second" },
]);
return results.map((result) => ({ key: result.key, ok: result.ok, output: result.output }));`;

	// Gated on purpose: this case owns the completion order, so the reference leg
	// must not settle before the drive says so (and the drive always settles both).
	const reference = gatedReferenceLeg((request) =>
		request.key === "a"
			? { status: "fulfilled", result: childResult(false, "a failed") }
			: { status: "fulfilled", result: childResult(true, "b done") },
	);
	const { leg: simulation, table } = simulationLeg([
		{ when: { key: "a" }, return: { ok: false, output: "a failed" }, completion: "gated" },
		{ when: { key: "b" }, return: { ok: true, output: "b done" }, completion: "gated" },
	]);

	const { reference: refRun, simulation: simRun } = await compareLegs({
		name: "runs.all out of order",
		script,
		reference,
		simulation,
		drive: async (leg) => {
			await until(() => leg.launches().length === 2, "both launches to open");
			leg.settle("b");
			await flush();
			leg.settle("a");
			await flush();
		},
	});

	const expected = [
		{ key: "a", ok: false, output: "a failed" },
		{ key: "b", ok: true, output: "b done" },
	];
	for (const [label, run] of [["reference", refRun], ["simulation", simRun]] as const) {
		assert.deepEqual(run.value, expected, `${label}: the batch result keeps the input order`);
		assert.equal(run.outcome, "completed", `${label}: a failed child inside runs.all is a value, not a rejection`);
		assert.deepEqual(settleOrder(run), ["b:fulfilled", "a:fulfilled"], `${label}: settlement order is the real one`);
		assert.deepEqual(run.calls.map((call) => call.openedAt), [1, 2], `${label}: both launches opened before either settled`);
	}
	table.assertFullyConsumed();
});

test("2. runs.run fails fast on a completed-but-failed child and never launches the next call", async () => {
	const script = `const first = await runs.run("a", { agent: "worker", task: "first" });
await runs.run("b", { agent: "worker", task: "never reached" });
return "unreachable";`;

	const reference = referenceLeg(() => ({ status: "fulfilled", result: childResult(false, "a failed") }));
	const { leg: simulation, table } = simulationLeg([{ when: { key: "a" }, return: { ok: false, output: "a failed" } }]);

	const { reference: refRun, simulation: simRun } = await compareLegs({ name: "runs.run failure boundary", script, reference, simulation });

	for (const [label, run] of [["reference", refRun], ["simulation", simRun]] as const) {
		assert.equal(run.outcome, "rejected", `${label}: a failed single call rejects the run`);
		assert.equal(run.error?.kind, "child", `${label}: the kernel's own failure kind is preserved`);
		assert.match(run.error?.message ?? "", /Run 'a' failed: a failed/u, label);
		assert.deepEqual(run.children.map((child) => [child.key, child.ok]), [["a", false]], `${label}: only the settled child is reported`);
		assert.equal(run.calls.length, 1, `${label}: fail-fast stops before the second launch`);
	}
	assert.deepEqual(simulation.launches(), ["a"], "the result table was asked for exactly one launch");
	table.assertFullyConsumed();
});

test("3. the same key with the same fingerprint reuses the launch and consumes one table entry", async () => {
	const script = `const first = await runs.run("a", { agent: "worker", task: "same" });
const second = await runs.run("a", { agent: "worker", task: "same" });
return [first.output, second.output];`;

	const reference = referenceLeg(() => ({ status: "fulfilled", result: childResult(true, "done") }));
	const { leg: simulation, table } = simulationLeg([{ when: { key: "a" }, return: { ok: true, output: "done" } }]);

	const { reference: refRun, simulation: simRun } = await compareLegs({ name: "fingerprint reuse", script, reference, simulation });

	for (const [label, run] of [["reference", refRun], ["simulation", simRun]] as const) {
		assert.deepEqual(run.value, ["done", "done"], label);
		assert.equal(run.calls.length, 1, `${label}: the kernel answered the repeat from the first launch`);
		assert.equal(run.calls[0]?.reuses, 1, label);
		assert.equal(run.calls[0]?.occurrence, 1, `${label}: reuse must not advance the occurrence`);
		assert.deepEqual(
			run.rawCalls.map((raw) => [raw.key, raw.reused, raw.launchCallId]),
			[
				["a", false, "call-1"],
				["a", true, "call-1"],
			],
			`${label}: the raw ledger keeps both calls linked to one launch`,
		);
	}
	table.assertFullyConsumed();

	// The other half of the same contract: a different fingerprint is still refused
	// by the kernel, so the table must not be asked for a second launch either.
	const conflict = `await runs.run("a", { agent: "worker", task: "same" });
await runs.run("a", { agent: "worker", task: "different" });
return "unreachable";`;
	const conflicting = simulationLeg([{ when: { key: "a" }, return: { ok: true, output: "done" } }]);
	const result = await compareLegs({
		name: "fingerprint conflict",
		script: conflict,
		reference: referenceLeg(() => ({ status: "fulfilled", result: childResult(true, "done") })),
		simulation: conflicting.leg,
	});
	assert.equal(result.simulation.outcome, "rejected");
	// The kernel refuses the conflicting duplicate itself (a script-level error, not a
	// child failure), and the table leg reproduces that boundary unchanged.
	assert.equal(result.simulation.error?.kind, "script");
	assert.match(result.simulation.error?.message ?? "", /Duplicate workflow key 'a' used with incompatible launch params/u);
	assert.equal(result.simulation.calls.length, 1);
	conflicting.table.assertFullyConsumed();
});

test("4. an abort after one child settles keeps that result, the pending call and the partial trace", async () => {
	const script = `emit("started");
const results = await runs.all([
	{ key: "fast", agent: "worker", task: "fast task" },
	{ key: "slow", agent: "worker", task: "slow task" },
]);
return results.map((result) => result.output);`;

	const reference = gatedReferenceLeg((request) =>
		request.key === "fast" ? { status: "fulfilled", result: childResult(true, "fast done") } : { status: "pending" },
	);
	const { leg: simulation, table } = simulationLeg([
		{ when: { key: "fast" }, return: { ok: true, output: "fast done" }, completion: "gated" },
		{ when: { key: "slow" }, return: { ok: true, output: "never" }, completion: "pending" },
	]);

	// The arrangement is two observable events, in this order, and nothing else
	// (pi-workflow-simulator#70 instance 1). The abort used to be triggered by a
	// `setImmediate` off the settle event, which raced the *pending* launch's dispatch:
	// one leg recorded `open fast, settle fast, open slow`, the other
	// `open fast, open slow, settle fast`, and `compareLegs` red once in 877 runs on a
	// difference the case does not care about. Waiting for both events makes the
	// interleaving an input instead of a coin flip.
	const { reference: refRun, simulation: simRun } = await compareLegs({
		name: "partial abort",
		script,
		reference,
		simulation,
		drive: async (leg, control) => {
			await until(() => leg.launches().length === 2, "both admitted launches to open");
			leg.settle("fast");
			// The kernel records the settlement in a microtask; a macrotask boundary is
			// what makes "one child has settled" observable before the abort.
			await flush();
			control.abort();
		},
	});

	for (const [label, run] of [["reference", refRun], ["simulation", simRun]] as const) {
		assert.equal(run.outcome, "rejected", label);
		assert.match(run.error?.message ?? "", /aborted/u, label);
		assert.deepEqual(run.children.map((child) => [child.key, child.ok, child.output]), [["fast", true, "fast done"]], `${label}: the completed child survives`);
		assert.deepEqual(run.emits, ["started"], `${label}: emitted evidence survives`);
		const pending = run.calls.filter((call) => call.outcome === "pending");
		assert.deepEqual(pending.map((call) => [call.key, call.occurrence]), [["slow", 1]], `${label}: pending is neither success nor failure`);
		assert.equal(pending[0]?.settledAt, undefined, label);
		assert.equal(run.trace.some((event) => event.kind === "call.settled" && event.key === "slow"), false, label);
		assert.deepEqual(settleOrder(run), ["fast:fulfilled"], label);
	}
	assert.deepEqual(table.outstanding(), [], "both declared entries were launched, even though one never settled");
	assert.deepEqual(table.consumed(), ["fast@1", "slow@1"]);
	assert.deepEqual(table.waiting(), [], "a permanently pending entry is not waiting for a completion step: it never settles");
});

test("5. return values, undefined and invalid returns cross the same serialization boundary", async () => {
	const cases: readonly (readonly [string, string, string, unknown])[] = [
		["return undefined", "return undefined;", "completed", null],
		["emit undefined", 'emit(undefined);\nemit({ step: 1 });\nreturn { ok: true, list: [1, null, "x"] };', "completed", { ok: true, list: [1, null, "x"] }],
		["invalid return", "return () => 1;", "rejected", undefined],
		["non-plain object return", "return new Date(0);", "rejected", undefined],
	];
	for (const [label, script, expectedOutcome, expectedValue] of cases) {
		const { leg: simulation, table } = simulationLeg([]);
		const { reference: refRun, simulation: simRun } = await compareLegs({
			name: label,
			script,
			reference: nonLaunchingReference(),
			simulation,
		});
		for (const run of [refRun, simRun]) {
			assert.equal(run.outcome, expectedOutcome, label);
			assert.deepEqual(run.value, expectedValue, label);
			assert.deepEqual(run.calls, [], `${label}: no launch happens in this case`);
		}
		if (expectedOutcome === "rejected") {
			assert.equal(simRun.error?.kind, "return-serialization", label);
		}
		assert.deepEqual(projectRun(simRun).emits, projectRun(refRun).emits, label);
		table.assertFullyConsumed();
	}
});
