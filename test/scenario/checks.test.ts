import test from "node:test";
import assert from "node:assert/strict";
import { delivered, scenarioHarness } from "./fixtures.ts";

/**
 * Check outcomes and verdict precedence (pi-workflow-simulator#21 items 3, design
 * #6 section 2).
 *
 * A scenario assertion that is simply false is a `failed` check (VIOLATION). A
 * check that *throws on its own* - a TypeError from reading a missing call, a
 * malformed return - is an `error` check (SIMULATION_ERROR), because the
 * scenario is broken rather than the workflow. Both must be recorded, and every
 * check must run even when an earlier one failed.
 */
const SCRIPT = 'const only = await runs.run("a", { agent: "worker", task: "single launch" });\nreturn only.output;';

test("a false assertion is a failed check while a check's own exception is an error", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: SCRIPT,
      results: [{ when: { key: "a" }, return: delivered("OUT") }],
      checks: {
        "plain-assertion": () => assert.equal(1, 2),
        "throwing-check": () => {
          const absent = undefined as unknown as { output: string };
          return assert.equal(absent.output, "OUT");
        },
        "runs-last": () => assert.equal(true, true),
      },
    });

    assert.deepEqual(
      result.checks.map((check) => [check.name, check.status]),
      [
        ["plain-assertion", "failed"],
        ["throwing-check", "error"],
        ["runs-last", "passed"],
      ],
      "every check runs independently and its own status is recorded",
    );
    assert.equal(result.verdict, "SIMULATION_ERROR", "an errored check outranks the failed one");
    assert.equal(result.execution.outcome, "completed", "the target itself completed; the checks judge it");
    assert.equal(result.expectation.matched, false);
  } finally {
    harness.dispose();
  }
});

test("only failed checks produce a VIOLATION, and the expectation compares the exact set", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: SCRIPT,
      results: [{ when: { key: "a" }, return: delivered("OUT") }],
      checks: {
        "carries-output": ({ result: view }) => assert.equal(view.value, "OUT"),
        "loses-context": ({ calls }) => assert.match(String(calls[0]?.params.task), /CURRENT_WORKER_OUTPUT/u),
      },
      expect: { verdict: "VIOLATION", failedChecks: ["loses-context"] },
    });

    assert.equal(result.verdict, "VIOLATION");
    assert.deepEqual(
      result.checks.map((check) => [check.name, check.status]),
      [
        ["carries-output", "passed"],
        ["loses-context", "failed"],
      ],
    );
    assert.deepEqual(result.expectation, {
      matched: true,
      expectedVerdict: "VIOLATION",
      failedChecks: ["loses-context"],
    });

    // An extra failure is not the reproduction the scenario claimed.
    const widened = await harness.run({
      script: SCRIPT,
      results: [{ when: { key: "a" }, return: delivered("OUT") }],
      checks: {
        "carries-output": () => assert.equal(1, 2),
        "loses-context": () => assert.equal(1, 2),
      },
      expect: { verdict: "VIOLATION", failedChecks: ["loses-context"] },
    });
    assert.equal(widened.verdict, "VIOLATION");
    assert.equal(widened.expectation.matched, false, "the failed set must match exactly, not be a superset");
    assert.deepEqual(widened.expectation.failedChecks, ["carries-output", "loses-context"]);
  } finally {
    harness.dispose();
  }
});
