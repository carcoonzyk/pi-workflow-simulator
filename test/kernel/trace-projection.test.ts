import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel } from "../../src/kernel/index.ts";
import { TraceProjector } from "../../src/kernel/trace.ts";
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

test("the report keeps a raw-call ledger that maps every raw call onto the launch that served it", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "ok") }));
	const result = await createSimulationKernel({
		script: `const first = await runs.run("a", { agent: "worker", task: "one" });
const second = await runs.run("a", { agent: "worker", task: "one" });
const third = await runs.run("b", { agent: "worker", task: "two" });
return [first.output, second.output, third.output];`,
		launch: launch.launch,
	}).run();

	assert.ok(result.rawCalls, "the report must expose the raw calls, not only the launches");
	assert.deepEqual(
		result.rawCalls.map((raw) => [raw.callId, raw.key, raw.reused, raw.launchCallId, raw.occurrence]),
		[
			["raw-1", "a", false, "call-1", 1],
			["raw-2", "a", true, "call-1", 1],
			["raw-3", "b", false, "call-2", 1],
		],
		"every raw call names the launch that answered it instead of being counted as 1 + reuses",
	);

	// The raw call names what it asked for: the kernel's own admission params, untransformed.
	assert.deepEqual(
		result.rawCalls.map((raw) => raw.params),
		[{ agent: "worker", task: "one" }, undefined, { agent: "worker", task: "two" }],
		"an admitted raw call carries its params; a reused call is answered without them and points at its launch",
	);
	assert.deepEqual(result.rawCalls.map((raw) => raw.refused === true), [false, false, false]);

	// Both directions are readable from the report: launch -> raw calls and raw -> launch.
	const rawByLaunch = new Map<string, string[]>();
	for (const raw of result.rawCalls) {
		const launchCallId = raw.launchCallId ?? "unlaunched";
		rawByLaunch.set(launchCallId, [...(rawByLaunch.get(launchCallId) ?? []), raw.callId]);
	}
	assert.deepEqual(
		[...rawByLaunch],
		[
			["call-1", ["raw-1", "raw-2"]],
			["call-2", ["raw-3"]],
		],
	);
	assert.deepEqual(
		result.calls.map((call) => [call.callId, call.reuses]),
		[
			["call-1", 1],
			["call-2", 0],
		],
	);

	// The trace carries the same identity, so the events tell the same story.
	const identity: (readonly [string, string, string | undefined])[] = [];
	for (const event of result.trace) {
		if (event.kind === "call.opened") identity.push(["opened", event.callId, event.rawCallId]);
		else if (event.kind === "call.reused") identity.push(["reused", event.callId, event.rawCallId]);
	}
	assert.deepEqual(identity, [
		["opened", "call-1", "raw-1"],
		["reused", "call-1", "raw-2"],
		["opened", "call-2", "raw-3"],
	]);
});

test("the projector refuses to settle twice and to reuse a key that never launched", () => {
	const projector = new TraceProjector();
	projector.open({ callId: "call-1", key: "a", occurrence: 1, params: {} });
	projector.settle("call-1", { status: "fulfilled", result: childResult(true, "ok") });
	assert.throws(() => projector.settle("call-1", { status: "fulfilled", result: childResult(true, "again") }), /settled twice/u);
	assert.throws(() => projector.reuse("missing"), /no launch was recorded/u);
	// #95 fix round 1: `pendingCalls` was a dead helper (no caller outside this file).
	// The claim it made is still asserted, on the record the projector publishes.
	assert.deepEqual(
		projector.calls().filter((call) => call.outcome === "pending"),
		[],
	);
});
