import test from "node:test";
import assert from "node:assert/strict";
import { childResult } from "../support/programmable-launch.ts";
import { compareLegs, flush, projectRun, settleOrder, until } from "./harness.ts";
import { gatedReferenceLeg, simulationLeg } from "./legs.ts";

/**
 * "Same input, same result", measured instead of assumed (pi-workflow-simulator#70
 * instance 1).
 *
 * The five differential cases each run once per gate, so a case can be green for a year
 * and still be a coin flip. `test/differential/five-cases.test.ts` case 4 is the one
 * that was observed red **once in 877 tests** on a difference the case does not care
 * about: the abort was triggered off a `setImmediate`, so whether `slow`'s launch had
 * been dispatched before the abort was decided by worker-message timing. The two legs
 * then disagreed on event order (`open fast, settle fast, open slow` versus
 * `open fast, open slow, settle fast`) and `compareLegs`'s exact projection comparison
 * failed.
 *
 * This file is the reason that cannot come back silently: it repeats the *same*
 * arrangement `REPEATS` times and requires one projection, and it pins the invariants
 * case 4 asserts on every single repetition instead of only on the first. Everything
 * the arrangement waits for is an observable kernel event - no sleep, no wall-clock
 * budget, no "retry until green".
 */
const REPEATS = 20;

const script = `emit("started");
const results = await runs.all([
	{ key: "fast", agent: "worker", task: "fast task" },
	{ key: "slow", agent: "worker", task: "slow task" },
]);
return results.map((result) => result.output);`;

function arrangement() {
	const reference = gatedReferenceLeg((request) =>
		request.key === "fast" ? { status: "fulfilled", result: childResult(true, "fast done") } : { status: "pending" },
	);
	const { leg: simulation, table } = simulationLeg([
		{ when: { key: "fast" }, return: { ok: true, output: "fast done" }, completion: "gated" },
		{ when: { key: "slow" }, return: { ok: true, output: "never" }, completion: "pending" },
	]);
	return { reference, simulation, table };
}

/** The one arrangement, run once: two observable events, then the abort. */
async function runOnce(index: number) {
	const { reference, simulation, table } = arrangement();
	const { reference: refRun, simulation: simRun } = await compareLegs({
		name: `partial abort (repeat ${String(index)})`,
		script,
		reference,
		simulation,
		drive: async (leg, control) => {
			await until(() => leg.launches().length === 2, "both admitted launches to open");
			leg.settle("fast");
			await flush();
			control.abort();
		},
	});
	for (const [label, run] of [
		["reference", refRun],
		["simulation", simRun],
	] as const) {
		assert.equal(run.outcome, "rejected", `${label} @${String(index)}`);
		assert.match(run.error?.message ?? "", /aborted/u, `${label} @${String(index)}`);
		assert.deepEqual(
			run.children.map((child) => [child.key, child.ok, child.output]),
			[["fast", true, "fast done"]],
			`${label} @${String(index)}: the completed child survives`,
		);
		assert.deepEqual(run.emits, ["started"], `${label} @${String(index)}`);
		assert.deepEqual(
			run.calls.map((call) => [call.key, call.outcome, call.settledAt === undefined]),
			[
				["fast", "fulfilled", false],
				["slow", "pending", true],
			],
			`${label} @${String(index)}: exactly one settlement and one pending call`,
		);
		assert.deepEqual(settleOrder(run), ["fast:fulfilled"], `${label} @${String(index)}`);
	}
	assert.deepEqual(table.outstanding(), [], `@${String(index)}: both declared entries were launched`);
	assert.deepEqual(table.consumed(), ["fast@1", "slow@1"], `@${String(index)}`);
	return JSON.stringify({ reference: projectRun(refRun), simulation: projectRun(simRun) });
}

test(`the abort-after-one-settles arrangement has one projection across ${String(REPEATS)} runs`, async () => {
	const projections: string[] = [];
	for (let index = 0; index < REPEATS; index += 1) projections.push(await runOnce(index));
	const distinct = new Set(projections);
	assert.equal(
		distinct.size,
		1,
		`the same input must produce the same projection every time; saw ${String(distinct.size)} variants across ${String(REPEATS)} runs:\n` +
			[...distinct].map((entry) => entry.slice(0, 400)).join("\n---\n"),
	);
});
