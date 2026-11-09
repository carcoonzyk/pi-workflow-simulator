import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel } from "../../src/kernel/index.ts";
import { tableLaunch } from "../support/table-launch.ts";

/**
 * A launch that never settles must not hang the simulator
 * (pi-workflow-simulator#14 item 3, design #4 section 3).
 *
 * The kernel watchdog exists for exactly one purpose: to stop the simulator from
 * waiting on its own deadlock. A trigger is therefore a *runner* fault
 * (`simulation-error`), never a scenario timeout and never a child failure - and
 * it must not rewrite the pending launch into a success or a failure.
 *
 * This case is the termination path every other async case depends on: without
 * it a pending launch is an unowned promise and `node --test` waits forever.
 */
const SCRIPT = `const result = await runs.run("a", { agent: "worker", task: "never settles" });
return result.output;`;

test("a pending launch the scenario never settles is ended by the watchdog, not by the fixture", async () => {
	const table = tableLaunch([{ when: { key: "a" }, return: { ok: true, output: "never" }, completion: "pending" }]);
	const startedAt = process.hrtime.bigint();

	// 500ms is a real watchdog budget: large enough that the kernel's worker thread
	// has started and performed the launch, small enough that the suite stays fast.
	const result = await createSimulationKernel({ script: SCRIPT, launch: table.launch, timeoutMs: 500 }).run();
	const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;

	assert.equal(result.outcome, "simulation-error", "a watchdog trigger is the runner's own fault");
	assert.equal(result.error?.kind, "timeout");
	assert.match(result.error?.message ?? "", /Workflow script timed out after 500ms/u);
	assert.equal(result.value, undefined);
	// The evidence survives: the launch is still pending, not settled by the trigger.
	assert.deepEqual(
		result.calls.map((call) => [call.key, call.occurrence, call.outcome, call.settledAt ?? null]),
		[["a", 1, "pending", null]],
	);
	assert.equal(result.trace.some((event) => event.kind === "call.settled"), false);
	assert.deepEqual(result.children, [], "a pending call is not a child result");
	assert.ok(elapsedMs < 5000, `the watchdog must fire promptly, took ${elapsedMs.toFixed(1)}ms`);
});

test("a child rejection is still an ordinary rejected run, not a runner fault", async () => {
	// The distinction is the invariant: only the watchdog path is a runner fault.
	const table = tableLaunch([{ when: { key: "a" }, throw: { name: "Error", message: "child exploded" } }]);
	const result = await createSimulationKernel({ script: SCRIPT, launch: table.launch, timeoutMs: 5000 }).run();

	assert.equal(result.outcome, "rejected");
	assert.equal(result.error?.kind, "child");
	assert.match(result.error?.message ?? "", /child exploded/u);
});

test("a scenario-settled run under the same watchdog completes", async () => {
	const table = tableLaunch([{ when: { key: "a" }, return: { ok: true, output: "done" } }]);
	const result = await createSimulationKernel({ script: SCRIPT, launch: table.launch, timeoutMs: 5000 }).run();

	assert.equal(result.outcome, "completed");
	assert.equal(result.value, "done");
	assert.equal(result.error, undefined);
});
