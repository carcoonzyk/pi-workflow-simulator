import test from "node:test";
import assert from "node:assert/strict";
import { scenarioHarness } from "./fixtures.ts";

/**
 * UNSUPPORTED cannot be laundered (pi-workflow-simulator#21 item 5, design #4
 * section 1 / #6 section 2).
 *
 * `runs.host` is an unmodelled capability. A workflow that wraps it in
 * try/catch and continues is exactly the shape that used to look green, so the
 * verdict must stay UNSUPPORTED even though the script returned a value, and it
 * must outrank a failing check.
 */
const SWALLOWING_HOST = [
  "try {",
  '  await runs.host("ci", { kind: "command", command: "npm test", timeoutMs: 1000 });',
  "} catch (error) {",
  "  // A real workflow does this for optional host steps; it must not launder the gap.",
  "}",
  'return "swallowed";',
].join("\n");

test("a caught runs.host stays UNSUPPORTED instead of becoming a PASS", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: SWALLOWING_HOST,
      results: [],
      checks: { "script-continued": ({ result: view }) => assert.equal(view.value, "swallowed") },
      expect: { verdict: "UNSUPPORTED" },
    });

    assert.equal(result.verdict, "UNSUPPORTED", "the swallowed refusal cannot become a verdict");
    assert.equal(result.execution.outcome, "unsupported");
    assert.deepEqual(
      result.kernel?.unsupported.map((capability) => [capability.feature, capability.operation]),
      [["runs.host", "runs.host('ci')"]],
      "the capability triple survives the catch",
    );
    assert.deepEqual(
      result.checks.map((check) => [check.name, check.status]),
      [["script-continued", "passed"]],
      "the check really passed; UNSUPPORTED still outranks PASS",
    );
    assert.equal(result.expectation.matched, true);
  } finally {
    harness.dispose();
  }
});

test("UNSUPPORTED outranks a failing check, and a broken check outranks both", async () => {
  const harness = scenarioHarness();
  try {
    const withFailure = await harness.run({
      script: SWALLOWING_HOST,
      results: [],
      checks: { "impossible": () => assert.equal(1, 2) },
    });
    assert.equal(withFailure.verdict, "UNSUPPORTED", "UNSUPPORTED outranks VIOLATION");
    assert.deepEqual(withFailure.checks.map((check) => [check.name, check.status]), [["impossible", "failed"]]);

    const withError = await harness.run({
      script: SWALLOWING_HOST,
      results: [],
      checks: {
        "broken": () => {
          const missing = undefined as unknown as { length: number };
          return assert.equal(missing.length, 1);
        },
      },
    });
    assert.equal(withError.verdict, "SIMULATION_ERROR", "SIMULATION_ERROR outranks UNSUPPORTED");
    assert.equal(withError.execution.outcome, "unsupported", "the execution boundary fact is unchanged");
  } finally {
    harness.dispose();
  }
});
