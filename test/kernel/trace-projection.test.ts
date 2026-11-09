import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel, pendingCalls, TraceProjector } from "../../src/kernel/index.ts";
import { childResult, programmableLaunch } from "../support/programmable-launch.ts";

test("open and settle never share a sequence number and seq is strictly monotonic", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "ok") }));
	const result = await createSimulationKernel({
		script: `const first = await runs.run("a", { agent: "worker", task: "one" });
const second = await runs.run("a", { agent: "worker", task: "one" });
const third = await runs.run("b", { agent: "worker", task: "two" });
emit({ done: 3 });
return [first.output, second.output, third.output];`,
		launch: launch.launch,
	}).run();

	assert.deepEqual(
		result.trace.map((event) => event.seq),
		result.trace.map((_event, index) => index + 1),
		"seq must be 1..n with no gap and no repeat",
	);
	assert.deepEqual(
		result.trace.map((event) => event.kind),
		["call.opened", "call.settled", "call.reused", "call.opened", "call.settled", "emit"],
	);

	const opened = result.trace.filter((event) => event.kind === "call.opened");
	const settled = result.trace.filter((event) => event.kind === "call.settled");
	assert.equal(opened.length, 2);
	assert.equal(settled.length, 2);
	for (const open of opened) {
		const settle = settled.find((event) => event.kind === "call.settled" && event.callId === open.callId);
		assert.ok(settle, `no settle event for ${open.callId}`);
		assert.notEqual(settle.seq, open.seq, "start and settle must not reuse a sequence number");
		assert.ok(settle.seq > open.seq);
	}

	assert.deepEqual(
		result.calls.map((call) => [call.callId, call.key, call.occurrence, call.outcome]),
		[
			["call-1", "a", 1, "fulfilled"],
			["call-2", "b", 1, "fulfilled"],
		],
	);
	assert.deepEqual(result.calls[1]?.params, { agent: "worker", task: "two" });
	const emitted = result.trace.find((event) => event.kind === "emit");
	assert.equal(emitted?.kind === "emit" ? emitted.index : undefined, 0);
	assert.deepEqual(emitted?.kind === "emit" ? emitted.value : undefined, { done: 3 });
});

test("the projector refuses to settle twice and to reuse a key that never launched", () => {
	const projector = new TraceProjector();
	projector.open({ callId: "call-1", key: "a", occurrence: 1, params: {} });
	projector.settle("call-1", { status: "fulfilled", result: childResult(true, "ok") });
	assert.throws(() => projector.settle("call-1", { status: "fulfilled", result: childResult(true, "again") }), /settled twice/u);
	assert.throws(() => projector.reuse("missing"), /no launch was recorded/u);
	assert.deepEqual(pendingCalls(projector.calls()), []);
});
