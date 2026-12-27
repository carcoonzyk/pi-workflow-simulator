import test from "node:test";
import assert from "node:assert/strict";
import type { LaunchRequest } from "../../src/contracts/launch.ts";
import { tableLaunch, TableLaunchError, type TableEntry } from "../support/table-launch.ts";

/**
 * The table fixture's own contract (pi-workflow-simulator#14 item 3): matching is
 * `key` + `occurrence`, and every mismatch is a loud error. A table that silently
 * answered an unknown call, or silently ignored an entry nobody asked for, would
 * turn a scenario typo into a green simulation.
 */
const SIGNAL = new AbortController().signal;

function request(key: string, occurrence = 1): LaunchRequest {
	return { callId: `call-${occurrence}`, key, params: { agent: "worker", task: key }, occurrence, reused: false };
}

test("the table matches on key and occurrence, and rejects an unknown launch by name", async () => {
	const table = tableLaunch([{ when: { key: "a" }, return: { ok: true, output: "done" } }]);
	assert.deepEqual(
		await table.launch(request("a"), SIGNAL),
		{ status: "fulfilled", result: { ok: true, output: "done" } },
		"a selector that matches answers with its own result",
	);
	await assert.rejects(table.launch(request("b"), SIGNAL), (error: unknown) => {
		assert.ok(error instanceof TableLaunchError);
		assert.match(error.message, /no result table entry for 'b@1';/u);
		assert.match(error.message, /available entries: 'a@1'/u, "the available selectors are listed so the typo is findable");
		return true;
	});
});

test("a duplicated or malformed entry is refused at construction, not at lookup time", () => {
	const cases: readonly (readonly [string, readonly TableEntry[], RegExp])[] = [
		["duplicate selector", [
			{ when: { key: "a" }, return: { ok: true, output: "first" } },
			{ when: { key: "a" }, return: { ok: true, output: "second" } },
		], /duplicate result table entry for 'a@1'/u],
		["return and throw together", [{ when: { key: "a" }, return: { ok: true, output: "x" }, throw: { name: "Error", message: "boom" } }], /exactly one of return\/throw/u],
		["neither return nor throw", [{ when: { key: "a" } }], /exactly one of return\/throw/u],
		["empty key", [{ when: { key: "" }, return: { ok: true, output: "x" } }], /non-empty string key/u],
		["zero occurrence", [{ when: { key: "a", occurrence: 0 }, return: { ok: true, output: "x" } }], /positive integer occurrence/u],
	];
	for (const [label, entries, pattern] of cases) {
		assert.throws(() => tableLaunch(entries), pattern, label);
	}
});

test("an entry can only answer one launch: a second ask for the same selector is an error", async () => {
	const table = tableLaunch([{ when: { key: "a" }, return: { ok: true, output: "done" } }]);
	await table.launch(request("a"), SIGNAL);
	await assert.rejects(table.launch(request("a"), SIGNAL), /result table entry 'a@1' was already consumed/u);
});

test("unconsumed entries are named, so a scenario typo cannot pass unnoticed", async () => {
	const table = tableLaunch([
		{ when: { key: "a" }, return: { ok: true, output: "done" } },
		{ when: { key: "typo", occurrence: 2 }, return: { ok: true, output: "never" } },
	]);
	await table.launch(request("a"), SIGNAL);
	assert.deepEqual(table.outstanding(), ["typo@2"]);
	assert.throws(() => table.assertFullyConsumed(), (error: unknown) => {
		assert.ok(error instanceof TableLaunchError);
		assert.match(error.message, /'typo@2'/u);
		return true;
	});
});

test("a gated entry stays pending until the scenario settles it, then answers with its own result", async () => {
	const table = tableLaunch([{ when: { key: "a" }, return: { ok: true, output: "late" }, completion: "gated" }]);
	let settled: unknown;
	const running = table.launch(request("a"), SIGNAL).then((outcome) => {
		settled = outcome;
	});
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(settled, undefined, "a gated launch must not settle on its own");
	assert.deepEqual(table.waiting(), ["a@1"]);
	table.settle("a");
	await running;
	assert.deepEqual(settled, { status: "fulfilled", result: { ok: true, output: "late" } });
	assert.deepEqual(table.waiting(), []);
	assert.throws(() => table.settle("a"), /'a@1' is not waiting for a completion step/u);
	assert.throws(() => table.settle("nope"), /no result table entry/u);
});

test("a throw entry reaches the launch boundary as a real rejection with the original shape", async () => {
	const table = tableLaunch([{ when: { key: "a" }, throw: { name: "ChildError", message: "child exploded" } }]);
	await assert.rejects(table.launch(request("a"), SIGNAL), (error: unknown) => {
		assert.ok(error instanceof Error);
		assert.equal(error.name, "ChildError");
		assert.equal(error.message, "child exploded");
		return true;
	});
});

test("a pending entry never settles and is reported as pending, not as a success", async () => {
	const table = tableLaunch([{ when: { key: "a" }, return: { ok: true, output: "never" }, completion: "pending" }]);
	assert.deepEqual(await table.launch(request("a"), SIGNAL), { status: "pending" });
	assert.deepEqual(table.waiting(), [], "a permanently pending entry is not waiting for a step");
	assert.deepEqual(table.outstanding(), []);
});

test("a fault label travels with the result and never changes the outcome", async () => {
	const table = tableLaunch([{ when: { key: "a" }, return: { ok: true, output: "x" }, fault: { kind: "truncated" } }]);
	assert.deepEqual(await table.launch(request("a"), SIGNAL), {
		status: "fulfilled",
		result: { ok: true, output: "x" },
		fault: { kind: "truncated" },
	});
});
