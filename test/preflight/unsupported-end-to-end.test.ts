import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSimulationKernel } from "../../src/kernel/index.ts";
import { assertPreflightOk, buildPreflight, PreflightRefusedError } from "../../src/preflight/index.ts";
import { childResult, programmableLaunch } from "../support/programmable-launch.ts";
import { makePreflightFixture, type PreflightFixture } from "../preflight/fixtures.ts";

/**
 * End-to-end UNSUPPORTED proof through the preflight (pi-workflow-simulator#14
 * item 2): a script that swallows the refusal must still end UNSUPPORTED, and the
 * capability triple the kernel recorded must survive preflight + run untouched.
 *
 * The second half is the part that protects the first: the same harness is shown
 * to be able to report a launch, so "no launch" and "no capability" below are
 * results rather than artefacts of a fixture nothing wired in.
 */
const SWALLOWING_HOST_SCRIPT = `try {
	await runs.host("ci", { kind: "command", command: "npm test", timeoutMs: 1000 });
} catch (error) {
	// A real workflow does this for optional host steps; it must not launder the gap.
}
return "swallowed";`;

function preflightFor(fixture: PreflightFixture) {
  return buildPreflight({
    scenarioPath: fixture.scenarioPath,
    cwd: fixture.cwd,
    homeDir: fixture.homeDir,
    env: fixture.env,
    definition: fixture.definition(),
  });
}

test("a preflighted script that catches runs.host still ends UNSUPPORTED with all three coordinates", async () => {
	const fixture = makePreflightFixture({ script: SWALLOWING_HOST_SCRIPT });
	try {
		const preflight = preflightFor(fixture);
		assert.equal(preflight.status, "ok", "the script itself validates: this is a runtime capability gap");

		const gated = assertPreflightOk(preflight);
		const script = readFileSync(gated.target.path, "utf8");
		assert.equal(script, SWALLOWING_HOST_SCRIPT, "the kernel runs the exact bytes the preflight digested");

		const launch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "unused") }));
		const result = await createSimulationKernel({ script, args: gated.args, launch: launch.launch }).run();

		assert.equal(result.outcome, "unsupported", "the caught refusal cannot become a completed run");
		assert.equal(result.value, "swallowed", "the script really did continue after catching");
		assert.equal(result.unsupported.length, 1);
		const [capability] = result.unsupported;
		assert.equal(capability?.feature, "runs.host");
		assert.equal(capability?.operation, "runs.host('ci')");
		assert.ok((capability?.reason ?? "").length > 0, "the report keeps the reason, not just the feature name");
		assert.equal(launch.count, 0, "a host step never launches a child");

		// Control: the identical pipeline on a script that touches nothing completes,
		// so "unsupported" above is caused by the capability and not by the harness.
		const clean = makePreflightFixture();
		try {
			const cleanPreflight = assertPreflightOk(preflightFor(clean));
			const controlLaunch = programmableLaunch(() => ({ status: "fulfilled", result: childResult(true, "worker output") }));
			const control = await createSimulationKernel({
				script: readFileSync(cleanPreflight.target.path, "utf8"),
				args: cleanPreflight.args,
				launch: controlLaunch.launch,
			}).run();
			assert.equal(control.outcome, "completed");
			assert.deepEqual(control.unsupported, []);
			assert.equal(controlLaunch.count, 1, "the fixture counts launches when a script really launches");
		} finally {
			clean.dispose();
		}
	} finally {
		fixture.dispose();
	}
});

test("a failed preflight cannot be carried into a simulation", () => {
	const fixture = makePreflightFixture({ script: SWALLOWING_HOST_SCRIPT });
	try {
		const refusals = [
			buildPreflight({ scenarioPath: fixture.scenarioPath, homeDir: fixture.homeDir, env: fixture.env, definition: fixture.definition() }),
			buildPreflight({
				scenarioPath: fixture.scenarioPath,
				cwd: fixture.cwd,
				homeDir: fixture.homeDir,
				env: fixture.env,
				definition: fixture.definition({ args: { bad: () => 1 } }),
			}),
		];
		for (const preflight of refusals) {
			assert.equal(preflight.status, "failed");
			assert.throws(
				() => assertPreflightOk(preflight),
				(error: unknown) => error instanceof PreflightRefusedError && error.errors.length > 0,
			);
		}
	} finally {
		fixture.dispose();
	}
});
