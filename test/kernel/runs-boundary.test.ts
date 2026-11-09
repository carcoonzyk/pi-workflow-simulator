import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel } from "../../src/kernel/index.ts";
import { childResult, deferred, programmableLaunch } from "../support/programmable-launch.ts";

const AGENT = '{ agent: "worker", task: "do it" }';

test("runs.all keeps input order even when the second child settles first, and the trace keeps the real order", async () => {
	// Both children are held open by explicit gates, so completion order is decided
	// by the test and not by microtask luck: "b" settles first while "a" (the first
	// launch, which fails) is still pending.
	const gateA = deferred<void>();
	const gateB = deferred<void>();
	const launch = programmableLaunch(async (request) => {
		await (request.key === "a" ? gateA.promise : gateB.promise);
		return { status: "fulfilled", result: request.key === "a" ? childResult(false, "a failed") : childResult(true, "b done") };
	});
	const kernel = createSimulationKernel({
		script: `const results = await runs.all([
	{ key: "a", agent: "worker", task: "first" },
	{ key: "b", agent: "worker", task: "second" },
]);
return results.map((result) => ({ key: result.key, ok: result.ok, output: result.output }));`,
		launch: launch.launch,
	});

	const running = kernel.run();
	while (launch.requests.length < 2) await new Promise((resolve) => setImmediate(resolve));
	gateB.resolve();
	await new Promise((resolve) => setImmediate(resolve));
	gateA.resolve();
	const result = await running;

	assert.equal(result.outcome, "completed");
	assert.deepEqual(result.value, [
		{ key: "a", ok: false, output: "a failed" },
		{ key: "b", ok: true, output: "b done" },
	]);

	// Launch order is the input order; settlement order is the real completion order.
	assert.deepEqual(launch.keys(), ["a", "b"]);
	const settled = result.trace.flatMap((event) => (event.kind === "call.settled" ? [`${event.key}:${event.outcome}`] : []));
	assert.deepEqual(settled, ["b:fulfilled", "a:fulfilled"]);
	assert.deepEqual(
		result.calls.map((call) => [call.key, call.occurrence, call.outcome]),
		[
			["a", 1, "fulfilled"],
			["b", 1, "fulfilled"],
		],
	);
});

test("runs.run turns a completed-but-failed child into a rejected single call, while runs.all returns it as ok:false", async () => {
	const launch = programmableLaunch((request) => ({ status: "fulfilled", result: childResult(false, `${request.key} failed`) }));

	const single = createSimulationKernel({
		script: `const result = await runs.run("a", ${AGENT});
return result.output;`,
		launch: launch.launch,
	});
	const rejected = await single.run();
	assert.equal(rejected.outcome, "rejected");
	assert.equal(rejected.error?.kind, "child");
	// The kernel keeps the original error text, stack included (#4 section 4).
	assert.match(rejected.error?.message ?? "", /Run 'a' failed: a failed/u);
	assert.equal(rejected.value, undefined);
	assert.deepEqual(
		rejected.children.map((child) => [child.key, child.ok, child.output]),
		[["a", false, "a failed"]],
	);

	const batch = createSimulationKernel({
		script: `const results = await runs.all([{ key: "a", agent: "worker", task: "do it" }]);
return results.map((result) => result.ok);`,
		launch: launch.launch,
	});
	const batched = await batch.run();
	assert.equal(batched.outcome, "completed");
	assert.deepEqual(batched.value, [false]);
});

test("a repeated key with an identical fingerprint reuses the launch instead of launching again", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "done") }));
	const kernel = createSimulationKernel({
		script: `const first = await runs.run("a", ${AGENT});
const second = await runs.run("a", ${AGENT});
return [first.output, second.output];`,
		launch: launch.launch,
	});

	const result = await kernel.run();

	assert.equal(result.outcome, "completed");
	assert.deepEqual(result.value, ["done", "done"]);
	assert.equal(launch.count, 1, "the kernel must reuse the fingerprint-equal launch, not call the adapter twice");
	assert.equal(result.calls.length, 1);
	assert.equal(result.calls[0]?.reuses, 1);
	const reuse = result.trace.filter((event) => event.kind === "call.reused");
	assert.equal(reuse.length, 1);
	assert.equal(reuse[0]?.callId, result.calls[0]?.callId);
	assert.equal(reuse[0]?.occurrence, 1, "reuse must not consume a new occurrence");
});

test("the same key with different params is still refused by the kernel", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "done") }));
	const kernel = createSimulationKernel({
		script: `await runs.run("a", ${AGENT});
await runs.run("a", { agent: "worker", task: "different" });
return "unreachable";`,
		launch: launch.launch,
	});

	const result = await kernel.run();

	assert.equal(result.outcome, "rejected");
	assert.match(result.error?.message ?? "", /Duplicate workflow key 'a' used with incompatible launch params/u);
	assert.equal(launch.count, 1, "the refused duplicate must not reach the adapter");
});

test("a retained run id resume reaches the launch verbatim (design #4 section 5)", async () => {
	// A retained run id is a *string* resume: the kernel forwards it to the launch
	// untouched. Resolving it is not a capability the simulator lacks, so it must
	// not be refused - only the keyed receipt lookup is unmodelled.
	const launch = programmableLaunch((request) => ({
		status: "fulfilled",
		result: { ok: true, output: `resumed:${String(request.params.resume)}`, runId: "run-456" },
	}));
	const result = await createSimulationKernel({
		script: `const first = await runs.run("a", { agent: "worker", task: "start" });
const resumed = await runs.run("b", { resume: "run-123", task: "continue" });
const padded = await runs.run("c", { resume: "  run-123  ", task: "continue" });
return [first.output, resumed.output, padded.output];`,
		launch: launch.launch,
	}).run();

	assert.equal(result.outcome, "completed");
	assert.deepEqual(result.value, ["resumed:undefined", "resumed:run-123", "resumed:  run-123  "]);
	// "Verbatim" is only proven by a value that a normalizer would change: the
	// padded id below would come back trimmed if anything resolved it on the way.
	assert.deepEqual(
		launch.requests.map((request) => [request.key, request.occurrence, request.params.resume]),
		[
			["a", 1, undefined],
			["b", 1, "run-123"],
			["c", 1, "  run-123  "],
		],
		"the resume id is handed to the launch exactly as the script wrote it, padding included",
	);
	assert.deepEqual(result.unsupported, []);
	assert.deepEqual(
		result.children.map((child) => [child.key, child.ok, child.output]),
		[
			["a", true, "resumed:undefined"],
			["b", true, "resumed:run-123"],
			["c", true, "resumed:  run-123  "],
		],
	);
	assert.deepEqual(
		result.calls.map((call) => [call.key, call.occurrence, call.params.resume]),
		[
			["a", 1, undefined],
			["b", 1, "run-123"],
			["c", 1, "  run-123  "],
		],
	);
});

test("a keyed workflow receipt resume stays fail-closed instead of silently completing", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "done") }));
	const result = await createSimulationKernel({
		script: `try {
	await runs.run("a", { resume: { workflowRunId: "wf-1", key: "a", latest: true }, task: "continue" });
} catch {}
return "swallowed";`,
		launch: launch.launch,
	}).run();

	assert.equal(result.outcome, "unsupported");
	assert.equal(result.value, "swallowed", "the script caught the refusal");
	assert.deepEqual(
		result.unsupported.map((capability) => [capability.feature, capability.operation]),
		[["runs.run.resume", "runs.run('a').resume"]],
	);
	assert.equal(launch.count, 0, "a keyed receipt needs a real run store, so no launch may happen");
	// The refusal happens before the launch, so it is the raw ledger's job to keep
	// the attempt visible - otherwise the report would show a run that simply
	// forgot a call it made.
	assert.deepEqual(
		result.rawCalls.map((raw) => [raw.callId, raw.key, raw.reused, raw.refused === true, raw.launchCallId]),
		[["raw-1", "a", false, true, undefined]],
		"the refused raw call is in the ledger, marked as refused and bound to no launch",
	);
	assert.deepEqual(result.rawCalls[0]?.params, { resume: { workflowRunId: "wf-1", key: "a", latest: true }, task: "continue" });
	assert.deepEqual(result.calls, [], "no actual launch exists for the refused call");
});

test("return and emit follow the kernel's serialization boundary", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "unused") }));

	const empty = await createSimulationKernel({ script: "return undefined;", launch: launch.launch }).run();
	assert.equal(empty.outcome, "completed");
	assert.equal(empty.value, null, "return undefined is persisted as null, not dropped");

	const emitted = await createSimulationKernel({
		script: `emit(undefined);
emit({ step: 1 });
return { ok: true, list: [1, null, "x"] };`,
		launch: launch.launch,
	}).run();
	assert.equal(emitted.outcome, "completed");
	assert.deepEqual(emitted.emits, [null, { step: 1 }]);
	assert.deepEqual(emitted.value, { ok: true, list: [1, null, "x"] });

	const invalid = await createSimulationKernel({ script: "return () => 1;", launch: launch.launch }).run();
	assert.equal(invalid.outcome, "rejected");
	assert.equal(invalid.error?.kind, "return-serialization");
	assert.match(invalid.error?.message ?? "", /return must be a JSON value|return must contain only plain JSON objects/u);
});

test("an aborted run keeps completed results, pending calls, emits and the partial trace", async () => {
	const controller = new AbortController();
	const emitted: (readonly unknown[])[] = [];
	const launch = programmableLaunch((request) =>
		request.key === "fast" ? { status: "fulfilled", result: childResult(true, "fast done") } : { status: "pending" },
	);
	let aborted = false;
	const kernel = createSimulationKernel({
		script: `emit("started");
const results = await runs.all([
	{ key: "fast", agent: "worker", task: "fast task" },
	{ key: "slow", agent: "worker", task: "slow task" },
]);
return results.map((result) => result.output);`,
		launch: launch.launch,
		signal: controller.signal,
		onEmit: (values) => emitted.push(values),
		onTrace: (events) => {
			if (aborted) return;
			if (!events.some((event) => event.kind === "call.settled" && event.key === "fast")) return;
			aborted = true;
			// Stop the run from the observable settle event, not from a semantic clock.
			// The macrotask hop only lets the kernel finish recording the settled child;
			// the workflow itself never observes a timer.
			setTimeout(() => controller.abort(), 0);
		},
	});

	const result = await kernel.run();

	assert.equal(result.outcome, "rejected");
	assert.deepEqual(
		result.children.map((child) => [child.key, child.ok, child.output]),
		[["fast", true, "fast done"]],
		"the completed child survives the abort",
	);
	assert.deepEqual(launch.keys(), ["fast", "slow"], "the pending call was launched");
	const pending = result.calls.filter((call) => call.outcome === "pending");
	assert.deepEqual(
		pending.map((call) => [call.key, call.occurrence]),
		[["slow", 1]],
		"a pending call is neither success nor failure",
	);
	assert.equal(result.calls.find((call) => call.key === "slow")?.settledAt, undefined);
	assert.equal(
		result.trace.some((event) => event.kind === "call.settled" && event.key === "slow"),
		false,
		"pending must not be settled by the abort",
	);
	assert.deepEqual(result.emits, ["started"]);
	assert.deepEqual(emitted, [["started"]]);
	assert.equal(result.trace.filter((event) => event.kind === "emit").length, 1);
	assert.deepEqual(
		result.rawCalls.map((raw) => [raw.key, raw.reused, raw.launchCallId]),
		[
			["fast", false, "call-1"],
			["slow", false, "call-2"],
		],
		"a pending launch still has its raw call bound to it",
	);
});

test("a kernel without an injected launch is refused at construction and performs no call", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "never") }));
	const noLaunch = { script: "return 1;", args: {} } as unknown as Parameters<typeof createSimulationKernel>[0];
	assert.throws(() => createSimulationKernel(noLaunch), /requires an injected launch adapter/u);
	assert.equal(launch.count, 0);

	// "performs no call" only means something if the same fixture can report a call:
	// the control below proves the counter is live, so the zero above is a result
	// and not an artefact of a fixture nothing ever wired in.
	const control = await createSimulationKernel({
		script: `await runs.run("a", ${AGENT});`,
		launch: launch.launch,
	}).run();
	assert.equal(control.outcome, "completed");
	assert.equal(launch.count, 1, "the fixture counts launches when a kernel really reaches it");
});
