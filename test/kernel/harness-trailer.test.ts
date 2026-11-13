import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel, type SimulationRunResult } from "../../src/kernel/index.ts";
import type { SimulationKernelOptions } from "../../src/kernel/simulation-kernel.ts";
import { childResult, programmableLaunch } from "../support/programmable-launch.ts";

/**
 * Host-trailer fidelity (pi-workflow-simulator#33 second case, design #4 text).
 *
 * An agent that declares an output binding has its output written to a file, and the
 * real host appends one line to the returned string:
 *
 *   \n\nOutput saved to: /path (5.7 KB, 68 lines). Read this file if needed.
 *
 * A workflow whose parser requires its machine block to be the *last* thing in the
 * string therefore passes in a simulator that never appends the line and fails on the
 * real machine - the whole reason the accident of #33 was green 9/9. These cases pin
 * the modelled line, its absence without a binding, and the false green the switch
 * can reproduce on demand.
 */

/** 40 lines of 30 bytes each: 1239 bytes, i.e. the real 1.2 KB / 40 lines trailer shape. */
const BODY = Array.from({ length: 40 }, (_, index) => `line ${String(index).padStart(2, "0")}${"x".repeat(23)}`).join("\n");
const BLOCK = `${BODY}\n=== END REVIEW ===`;
const BINDING = "/absolute/project/.pi/agent/sessions/out/review.md";

/** The figures the host derives from the file it just wrote; recomputed here independently. */
function hostFigures(bytes: string): { readonly kb: string; readonly lines: number } {
	return { kb: (new TextEncoder().encode(bytes).length / 1024).toFixed(1), lines: bytes.split("\n").length };
}

/**
 * The one line the host appends for `body`, built from the figures above.
 *
 * The kernel's tail helpers are internal (pi-workflow-simulator#95), so the cases below
 * build the expected line from an independently computed figure pair and compare it with
 * what the *kernel* returned - a helper that agreed with itself would prove nothing.
 */
function hostTail(body: string): string {
	const figures = hostFigures(body);
	return `\n\nOutput saved to: ${BINDING} (${figures.kb} KB, ${figures.lines} lines). Read this file if needed.`;
}

async function runReview(options: Partial<SimulationKernelOptions> = {}, output = BLOCK): Promise<SimulationRunResult> {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, output) }));
	return createSimulationKernel({
		script: `const review = await runs.run("review", { agent: "reviewer", task: "review", output: "${BINDING}" });
return review.output;`,
		launch: launch.launch,
		...options,
	}).run();
}

/** The victim's own criterion: the machine block must be the last thing in the string. */
async function runCriterion(harnessTrailer: "host" | "off" = "host"): Promise<SimulationRunResult> {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, BLOCK) }));
	return createSimulationKernel({
		script: `const review = await runs.run("review", { agent: "reviewer", task: "review", output: "${BINDING}" });
const atEnd = review.output.endsWith("=== END REVIEW ===");
return { atEnd: atEnd, status: atEnd ? "PASS" : "UNPARSED" };`,
		launch: launch.launch,
		harnessTrailer,
	}).run();
}

test("an output binding appends the host trailer, with figures derived from the saved body", async () => {
	const result = await runReview();
	const figures = hostFigures(BLOCK);
	assert.equal(result.outcome, "completed");
	const output = result.value as string;
	assert.equal(
		output,
		`${BLOCK}\n\nOutput saved to: ${BINDING} (${figures.kb} KB, ${figures.lines} lines). Read this file if needed.`,
		"the trailer is the exact line the host appends, and its figures describe the body it was appended to",
	);
});

test("no output binding means no trailer: the child's own string is handed over untouched", async () => {
	const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, BLOCK) }));
	const result = await createSimulationKernel({
		script: `const review = await runs.run("review", { agent: "reviewer", task: "review" });
return review.output;`,
		launch: launch.launch,
	}).run();
	assert.equal(result.value, BLOCK, "an agent without a binding has nothing written to disk, so nothing is appended");
});

test("the #33 accident is reproducible: a block-at-the-end criterion fails once the trailer is modelled", async () => {
	const result = await runCriterion();
	assert.deepEqual(result.value, { atEnd: false, status: "UNPARSED" }, "the host trailer is exactly what makes the end-anchored criterion false");
});

test("the switch reproduces the pre-#33 simulator: the same criterion passes when the trailer is not modelled", async () => {
	// The defect version of the accident, on demand: nothing here asserts that the gap is
	// gone - it asserts that the gap is (a) reachable and (b) named, so the green below is
	// visibly a *choice* (`harnessTrailer: "off"`) instead of the silent default it used to be.
	const result = await runCriterion("off");
	assert.deepEqual(result.value, { atEnd: true, status: "PASS" }, "without the trailer the block really is last, so the scenario is green on a dispatch the host would reject");
});

test("a user's own same-shape line is prose: the host appends after it and edits nothing", async () => {
	// The user's own prose that *looks* like a trailer but whose figures do not describe the
	// body in front of it. The host derived its numbers from the file it wrote, so a suffix
	// whose numbers are wrong was written by the script - treating it as the host tail would
	// edit the script's own text and could delete the machine block it was about to parse.
	const written = BLOCK + "\n\nOutput saved to: /notes/review.md (9.9 KB, 4096 lines). Read this file if needed.";
	assert.equal(
		(await runReview({}, written)).value,
		written + hostTail(written),
		"the prose survives byte for byte and the host's own line is appended after it",
	);

	// The host appends at the end, so the same words mid-string are not a tail either.
	const midString = "Output saved to: /notes/review.md (1.2 KB, 41 lines). Read this file if needed." + "\n" + BLOCK;
	assert.equal((await runReview({}, midString)).value, midString + hostTail(midString), "the same words mid-string are untouched");
});

test("the host appends its trailer once: a body that already ends with one does not gain a second", async () => {
	// Byte-exact recognition: the tail's own figures describe BLOCK, so this is the host's
	// line and a second one would be a duplicate, not a repair.
	const already = BLOCK + hostTail(BLOCK);
	assert.equal((await runReview({}, already)).value, already, "one output has one saved-file line, exactly like the host writes it");
});

