import test from "node:test";
import assert from "node:assert/strict";
import { createLaunchEngine } from "../../src/scenario/launch-engine.ts";
import { prepareScenarioData } from "../../src/scenario/data.ts";
import { composeVerdict } from "../../src/scenario/verdict.ts";
import { delivered, faultCodes, scenarioHarness } from "./fixtures.ts";

/**
 * Repeated and unknown launches (pi-workflow-simulator#21 item 2, design #3 / #4 section 2).
 *
 * Matching is by { key, occurrence } of the *actual* fake launch. Two distinct
 * situations must not be confused:
 *
 * - a launch the table never describes is an **unknown call** (end to end below);
 * - an entry that a second launch asks for again is a **duplicate match**. The
 *   kernel already refuses an incompatible duplicate key before launching anything,
 *   and the only other way to get a second actual launch is kernel auto-resume,
 *   whose child shape (results/usage) the A0 launch projection deliberately does
 *   not expose - so this branch is proven at the engine seam, where it lives, and
 *   the kernel-level test pins that the simulator never invents a second launch.
 */

test("the same launch identity asked twice is a duplicate match, not a second answer", async () => {
  const { table, plan } = prepareScenarioData([{ when: { key: "a" }, return: delivered("ONLY ONCE") }], []);
  const engine = createLaunchEngine({
    table,
    steps: plan.steps,
    eventNumber: () => 1,
    endRun: (error) => {
      throw error;
    },
  });
  const request = { callId: "call-1", key: "a", params: { task: "one" }, occurrence: 1, reused: false };

  const first = await engine.launch(request, new AbortController().signal);
  assert.equal(first.status, "fulfilled");
  await assert.rejects(
    engine.launch(request, new AbortController().signal),
    /was already consumed/u,
  );

  assert.deepEqual(faultCodes({ faults: engine.faults() } as never), ["duplicate-match"]);
  const verdict = composeVerdict({
    faults: engine.faults(),
    kernelOutcome: "rejected",
    unsupportedCount: 0,
    checks: [],
  });
  assert.equal(verdict, "SIMULATION_ERROR", "an engine fault outranks every run result");
});

test("the kernel refuses an incompatible duplicate key before any second launch", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: [
        'const first = await runs.run("a", { agent: "worker", task: "first delivery" });',
        'const second = await runs.run("a", { agent: "worker", task: "second delivery" });',
        "return [first.output, second.output];",
      ].join("\n"),
      results: [{ when: { key: "a" }, return: delivered("FIRST") }],
    });

    assert.equal(result.calls.length, 1, "the kernel refused the repeat before launching it");
    assert.match(result.kernel?.error?.message ?? "", /Duplicate workflow key 'a'/u);
    assert.deepEqual(faultCodes(result), [], "the refusal is a kernel fact, not a table defect");
    assert.equal(result.execution.outcome, "rejected");
  } finally {
    harness.dispose();
  }
});

test("a launch the table never describes is an unknown call", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: 'const ghost = await runs.run("ghost", { agent: "worker", task: "nobody planned this" });\nreturn ghost.output;',
      results: [],
    });

    assert.equal(result.verdict, "SIMULATION_ERROR");
    assert.deepEqual(faultCodes(result), ["unknown-call"]);
    assert.match(result.faults[0]?.message ?? "", /ghost@1/u);
    assert.deepEqual(result.calls.map((entry) => [entry.key, entry.outcome]), [["ghost", "rejected"]]);
  } finally {
    harness.dispose();
  }
});
