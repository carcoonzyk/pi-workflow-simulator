import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel, type SimulationRunResult } from "../../src/kernel/index.ts";
import { childResult, programmableLaunch } from "../support/programmable-launch.ts";

/**
 * Launch-shape fidelity (pi-workflow-simulator#33 case 1, design #4 text).
 *
 * The real host validates the dispatch params before it spawns the child: a
 * `task` that is not a non-empty string makes the child preflight fail
 * (`input.task?.trim is not a function` for the array shape) and the run dies in
 * 0 s. The Fake Launch must refuse the same shapes at the same seam - immediately
 * before a fake child is created - otherwise a scenario is green on a dispatch the
 * real machine never accepts.
 *
 * Every case here is behavioural: what the kernel *did* (which launches reached the
 * adapter, which children exist, which raw calls are in the ledger) and what the
 * script observed (the rejection text). Nothing asserts that a source line exists.
 */

/** One `runs.run` over an arbitrary params expression, with a live fake child behind it. */
async function dispatch(paramsSource: string): Promise<{ run: SimulationRunResult; launches: readonly string[] }> {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "child ran") }));
	const run = await createSimulationKernel({
		script: `const child = await runs.run("preflight", ${paramsSource});\nreturn child.output;`,
		launch: launch.launch,
	}).run();
	return { run, launches: launch.keys() };
}

test("an array task is refused before the fake child exists: no launch, no adapter child, no occurrence", async () => {
	const { run, launches } = await dispatch('{ agent: "worker", task: ["brief line"] }');

	assert.equal(run.outcome, "rejected", "a dispatch the real host refuses is a rejected run, not a completed one");
	assert.equal(run.error?.kind, "child", "the kernel keeps its own child-failure classification");
	assert.match(run.error?.message ?? "", /task must be a non-empty string, saw array/u);
	assert.match(run.error?.message ?? "", /\[launch-shape:task-not-a-string\]/u, "the refusal is named, not a generic failure");
	assert.equal(launches.length, 0, "a refused dispatch must never reach the fake child");
	assert.deepEqual(run.calls, [], "a refused dispatch is not an actual launch");
	// The kernel keeps one failed child record - its own conversion of the throw (#32) - but
	// that record is the refusal text, never a result the fake adapter produced.
	assert.deepEqual(
		run.children.map((child) => [child.key, child.ok]),
		[["preflight", false]],
	);
	assert.match(run.children[0]?.error ?? "", /\[launch-shape:task-not-a-string\]/u);
});

test("every non-string JSON task shape is refused by name (array, object, number, boolean, null)", async () => {
	const shapes: readonly (readonly [string, string])[] = [
		["array", '["brief"]'],
		["object", '{ text: "brief" }'],
		["number", "42"],
		["boolean", "true"],
		["null", "null"],
	];
	for (const [shape, literal] of shapes) {
		const { run, launches } = await dispatch(`{ agent: "worker", task: ${literal} }`);
		assert.equal(run.outcome, "rejected", `a ${shape} task is a rejected run`);
		assert.match(run.error?.message ?? "", new RegExp(`task must be a non-empty string, saw ${shape}`, "u"), `a ${shape} task is named`);
		assert.match(run.error?.message ?? "", /\[launch-shape:task-not-a-string\]/u, `a ${shape} task carries the classification`);
		assert.equal(launches.length, 0, `a ${shape} task never reaches the fake child`);
	}
});

test("an empty or whitespace-only task is refused as task-empty, not launched", async () => {
	for (const literal of ['""', '"   "', '"\\n\\t "']) {
		const { run, launches } = await dispatch(`{ agent: "worker", task: ${literal} }`);
		assert.equal(run.outcome, "rejected", `task ${literal} is a rejected run`);
		assert.match(run.error?.message ?? "", /task must be a non-empty string, saw (empty|whitespace-only) string/u);
		assert.match(run.error?.message ?? "", /\[launch-shape:task-empty\]/u, "the empty shape has its own code");
		assert.equal(launches.length, 0, `task ${literal} never reaches the fake child`);
	}
});

test("agent and cwd keep their shapes too: a non-string or blank value is refused at the same seam", async () => {
	const cases: readonly (readonly [string, string, RegExp])[] = [
		['{ agent: ["worker"], task: "do it" }', "agent", /agent must be a non-empty string, saw array/u],
		['{ agent: "", task: "do it" }', "agent", /agent must be a non-empty string, saw empty string/u],
		['{ agent: "worker", cwd: 42, task: "do it" }', "cwd", /cwd must be a non-empty string, saw number/u],
		['{ agent: "worker", cwd: "  ", task: "do it" }', "cwd", /cwd must be a non-empty string, saw whitespace-only string/u],
	];
	for (const [params, field, message] of cases) {
		const { run, launches } = await dispatch(params);
		assert.equal(run.outcome, "rejected", `${params} is a rejected run`);
		assert.match(run.error?.message ?? "", message, `${field} shape is named`);
		assert.match(run.error?.message ?? "", new RegExp(`\\[launch-shape:${field}-not-a-string\\]`, "u"));
		assert.equal(launches.length, 0, `${params} never reaches the fake child`);
	}
});

test("a valid task reaches the fake child verbatim: the gate never rewrites or over-rejects", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "child ran") }));
	const padded = "  do it  ";
	const run = await createSimulationKernel({
		script: `const child = await runs.run("preflight", { agent: "worker", task: "${padded}" });\nreturn child.output;`,
		launch: launch.launch,
	}).run();

	assert.equal(run.outcome, "completed");
	assert.equal(launch.requests[0]?.params["task"], padded, "the kernel hands the task over untouched, padding included");
	assert.equal(launch.count, 1, "the live control proves the fake child is still reachable");
});

test("a refused task leaves zero downstream dispatch: the review launch never happens", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "child ran") }));
	const run = await createSimulationKernel({
		script: `const worker = await runs.run("worker", { agent: "worker", task: ["brief"] });
const review = await runs.run("review", { agent: "reviewer", task: "review: " + worker.output });
return [worker.output, review.output];`,
		launch: launch.launch,
	}).run();

	assert.equal(run.outcome, "rejected");
	assert.match(run.error?.message ?? "", /\[launch-shape:task-not-a-string\]/u);
	assert.deepEqual(launch.keys(), [], "neither the refused worker nor the review after it may launch");
	assert.deepEqual(run.calls, []);
});

test("inside runs.all the refusal is one failed child, not the whole batch", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "child ran") }));
	const run = await createSimulationKernel({
		script: `const results = await runs.all([
	{ key: "bad", agent: "worker", task: ["brief"] },
	{ key: "good", agent: "worker", task: "do it" },
]);
return results.map((result) => ({ key: result.key, ok: result.ok, error: result.error ?? null }));`,
		launch: launch.launch,
	}).run();

	assert.equal(run.outcome, "completed", "runs.all keeps its collectFailure boundary: a refused child is data, not a throw");
	assert.deepEqual(launch.keys(), ["good"], "only the well-shaped sibling launched");
	const value = run.value as readonly { readonly key: string; readonly ok: boolean; readonly error: string | null }[];
	assert.deepEqual(value.map((entry) => [entry.key, entry.ok]), [["bad", false], ["good", true]]);
	assert.match(value[0]?.error ?? "", /\[launch-shape:task-not-a-string\]/u, "the failed child carries the named refusal");
});

test("the refused call stays in the raw ledger, marked refused and bound to no launch", async () => {
	const { run } = await dispatch('{ agent: "worker", task: ["brief"] }');

	assert.deepEqual(
		run.rawCalls.map((raw) => [raw.key, raw.refused === true, raw.launchCallId]),
		[["preflight", true, undefined]],
		"the script really made the call, so the report must show it - refused, not forgotten",
	);
	assert.deepEqual(run.rawCalls[0]?.params, { agent: "worker", task: ["brief"] });
});

test("a task the kernel's own JSON-value check refuses is still refused before any launch", async () => {
	// `task: undefined` never reaches the shape gate: the kernel's JSON-value check owns
	// that boundary. Pinned so the gate cannot take credit for a refusal it does not make.
	const { run, launches } = await dispatch('{ agent: "worker", task: undefined }');
	assert.equal(run.outcome, "rejected");
	assert.match(run.error?.message ?? "", /must be a JSON value; received undefined/u);
	assert.equal(launches.length, 0);
});
