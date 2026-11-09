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

test("runs.steer without a prior launch is still UNSUPPORTED, not a silent completion", async () => {
	// The kernel refuses the steer itself ("requires a prior launch") before the
	// steer option runs, so a refusal stub alone never sees this call. The touch
	// comes from the kernel's own trace of the attempt, which it records first.
	const result = await caught(`try { await runs.steer("a", "please change direction"); } catch {}
return "swallowed";`);

	assert.equal(result.outcome, "unsupported");
	assert.equal(result.value, "swallowed");
	assert.deepEqual(
		result.unsupported.map((capability) => capability.feature),
		["runs.steer"],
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
	// "stay visible" is the claim in the test name, so it needs its own assertion:
	// the stage launch is reported even though runs.lanes itself is refused.
	assert.deepEqual(
		result.calls.map((call) => [call.key, call.occurrence, call.outcome]),
		[["lane-a.s1", 1, "fulfilled"]],
	);
});

/**
 * Every way a workflow script can *read* one of the timer names. The scan cannot
 * resolve object identity ("const g = globalThis" and "globalThis" are the same
 * thing to a syntax tree), so the domain is "any read of a timer name", not
 * "a call that looks like a global call". Each row must be refused on its own:
 * a form that silently completed here would be a green run on a clock the
 * scenario never observes (design #4 section 1).
 */
const TIMER_READ_FORMS: readonly (readonly [label: string, feature: string, script: string])[] = [
	["member read on the global object", "timer.setTimeout", `try { globalThis.setTimeout(() => {}, 1); } catch {} return "swallowed";`],
	[
		"member read through an alias of the global object",
		"timer.setTimeout",
		`const g = globalThis;
try { g.setTimeout(() => {}, 1); } catch {}
return "swallowed";`,
	],
	["member read of the interval timer", "timer.setInterval", `try { globalThis.setInterval(() => {}, 1); } catch {} return "swallowed";`],
	["optional member read", "timer.setTimeout", `try { globalThis?.setTimeout(() => {}, 1); } catch {} return "swallowed";`],
	[
		"timer destructured out of the global object",
		"timer.setTimeout",
		`const { setTimeout } = globalThis;
try { setTimeout(() => {}, 1); } catch {}
return "swallowed";`,
	],
	[
		"computed timer name read through a global alias",
		"timer.setTimeout",
		`const clock = globalThis;
try { clock["set" + "Timeout"](() => {}, 1); } catch {}
return "swallowed";`,
	],
	[
		"computed timer name read through a chained alias",
		"timer.setInterval",
		`const root = globalThis;
const clock = root;
try { clock["set" + "Interval"](() => {}, 1); } catch {}
return "swallowed";`,
	],
];

test("every read of a timer name is refused, whatever expression the name arrives through", async () => {
	for (const [label, feature, script] of TIMER_READ_FORMS) {
		const result = await caught(script);
		assert.equal(result.outcome, "unsupported", label);
		assert.equal(result.value, "swallowed", `${label}: the script caught the refusal and kept running`);
		assert.deepEqual(
			result.unsupported.map((capability) => capability.feature),
			[feature],
			label,
		);
	}
});

test("a field name or a comment naming a timer is a definition, not a capability", async () => {
	// The other half of the scan's domain: a property key defines a field, it does
	// not read a global. Flagging this would refuse a deterministic script.
	const result = await caught(`const limits = { setTimeout: 30, setInterval: 5, clearTimeout: 1 };
// setTimeout is only a name in this comment.
return Object.keys(limits).length;`);

	assert.equal(result.outcome, "completed");
	assert.deepEqual(result.unsupported, []);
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

test("a dynamically named read through a global alias is refused, not only a literal global", async () => {
	// The name is not resolvable at all here (it lives in a variable), so the base
	// object is the only evidence left: an alias of the global object has to be
	// refused exactly like `globalThis` itself.
	const result = await caught(`const clock = globalThis;
const name = "set" + "Timeout";
try { clock[name](() => {}, 1); } catch {}
return "swallowed";`);
	assert.equal(result.outcome, "unsupported");
	assert.deepEqual(
		result.unsupported.map((capability) => capability.feature),
		["global.clock"],
	);
});

test("a computed member whose name statically spells a timer is a timer read, whatever the base", async () => {
	// Deliberate over-approximation: the base is a script-local object, but the
	// property expression still spells a timer name, and a read of that name is
	// the scan's domain. A visible UNSUPPORTED beats a missed clock.
	const result = await caught(`const limits = { setTimeout: 1 };
try { limits["set" + "Timeout"]; } catch {}
return "swallowed";`);
	assert.equal(result.outcome, "unsupported");
	assert.deepEqual(
		result.unsupported.map((capability) => capability.feature),
		["timer.setTimeout"],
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
