import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel } from "../../src/kernel/index.ts";
import { childResult, programmableLaunch } from "../support/programmable-launch.ts";

const neverLaunched = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "unused") }));

/**
 * Every case below lets the *script* swallow the refusal. A swallowed error
 * would look like a normal completion, which is exactly the false green design
 * #4 section 1 forbids: the run must stay UNSUPPORTED regardless.
 */
async function caught(script: string) {
	const result = await createSimulationKernel({ script, launch: neverLaunched.launch }).run();
	return result;
}

test("a workflows script that catches runs.host still ends UNSUPPORTED", async () => {
	const result = await caught(`try {
	await runs.host("ci", { kind: "command", command: "npm test", timeoutMs: 1000 });
} catch (error) {
	// A real workflow does this for optional host steps; it must not launder the gap.
}
return "swallowed";`);

	assert.equal(result.outcome, "unsupported");
	assert.equal(result.value, "swallowed", "the script really did continue after catching");
	assert.deepEqual(
		result.unsupported.map((capability) => [capability.feature, capability.operation]),
		[["runs.host", "runs.host('ci')"]],
	);
});

test("mission state is UNSUPPORTED even when the workflow catches both get and set", async () => {
	const result = await caught(`try { await state.get("phase"); } catch {}
try { await state.set("phase", "done"); } catch {}
return "swallowed";`);

	assert.equal(result.outcome, "unsupported");
	assert.deepEqual(
		result.unsupported.map((capability) => [capability.feature, capability.operation]),
		[
			["mission.state", "state.get('phase')"],
			["mission.state", "state.set('phase')"],
		],
		"one entry per touched operation, in touch order",
	);
});

test("runs.status is UNSUPPORTED without an injected status source", async () => {
	const result = await caught(`try { await runs.status("a"); } catch {}
return "swallowed";`);
	assert.equal(result.outcome, "unsupported");
	assert.deepEqual(
		result.unsupported.map((capability) => capability.feature),
		["runs.status"],
	);
});

test("runs.steer after a launch is UNSUPPORTED", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "done") }));
	const result = await createSimulationKernel({
		script: `await runs.run("a", { agent: "worker", task: "do it" });
try { await runs.steer("a", "please change direction"); } catch {}
return "swallowed";`,
		launch: launch.launch,
	}).run();
	assert.equal(result.outcome, "unsupported");
	assert.deepEqual(
		result.unsupported.map((capability) => capability.feature),
		["runs.steer"],
	);
});

test("runs.lanes is UNSUPPORTED although its stage launches stay visible", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "stage done") }));
	const result = await createSimulationKernel({
		script: `try {
	await runs.lanes([{ key: "lane-a", stages: [{ key: "s1", agent: "worker", task: "do it" }] }]);
} catch {}
return "swallowed";`,
		launch: launch.launch,
	}).run();
	assert.equal(result.outcome, "unsupported");
	assert.deepEqual(
		result.unsupported.map((capability) => capability.feature),
		["runs.lanes"],
	);
});

test("a script-owned timer is refused before the run instead of passing on an unobserved clock", async () => {
	const result = await caught(`try {
	await new Promise((resolve) => setTimeout(resolve, 1));
} catch {}
return "swallowed";`);

	assert.equal(result.outcome, "unsupported");
	assert.deepEqual(
		result.unsupported.map((capability) => capability.feature),
		["timer.setTimeout"],
	);
});

test("computed access on a global object is refused: the name cannot be resolved statically", async () => {
	const result = await caught(`try {
	const clock = globalThis["set" + "Timeout"];
} catch {}
return "swallowed";`);
	assert.equal(result.outcome, "unsupported");
	assert.deepEqual(
		result.unsupported.map((capability) => capability.feature),
		["global.globalThis"],
	);
});

test("a plain mention of a timer name inside a task string is not a capability", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "done") }));
	const result = await createSimulationKernel({
		script: `const task = "explain why setTimeout is dangerous";
return task.length > 0;`,
		launch: launch.launch,
	}).run();
	assert.equal(result.outcome, "completed");
	assert.deepEqual(result.unsupported, []);
});
