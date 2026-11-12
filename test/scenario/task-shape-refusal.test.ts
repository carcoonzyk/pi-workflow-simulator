import test from "node:test";
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { scenarioHarness } from "./fixtures.ts";

/**
 * Launch-shape refusal at the scenario layer (pi-workflow-simulator#33 case 1).
 *
 * The target below is the victim of the real accident: it builds the child's `task` as
 * an array (`[...].concat(...)` without the `.join("\\n")`) and hands it to `runs.run`.
 * On the real machine the child preflight dies in 0 s; a simulator that answers every
 * shape from the table is green here and the workflow ships broken.
 *
 * The two legs below are one measurement: the well-shaped control proves the review
 * launch is reachable, so the refused leg's empty call list is a refusal and not a
 * target that never had a second launch in it.
 */

const ARRAY_TASK_SCRIPT = [
  'const brief = ["round 1: read the ticket", "round 2: run the gate"];',
  'const worker = await runs.run("worker", { agent: "worker", task: brief });',
  'const review = await runs.run("review", { agent: "worker", task: "review: " + worker.output });',
  "return { worker: worker.output, review: review.output };",
].join("\n");

const WELL_SHAPED_SCRIPT = [
  'const brief = ["round 1: read the ticket", "round 2: run the gate"].join("\\n");',
  'const worker = await runs.run("worker", { agent: "worker", task: brief });',
  'const review = await runs.run("review", { agent: "worker", task: "review: " + worker.output });',
  "return { worker: worker.output, review: review.output };",
].join("\n");

/** The launch keys a run really performed, in order. */
function launchedKeys(context: CheckContext): string[] {
  return context.calls.map((call) => call.key);
}

test("an array task refuses the whole run before dispatch: worker never launches and no review follows", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: ARRAY_TASK_SCRIPT,
      // No entry at all: the refusal happens before the result table is consulted, so the
      // scenario needs no fake answer for a dispatch the host would never accept.
      results: [],
      checks: {
        "zero-downstream-dispatch": (context) => {
          assert.deepEqual(launchedKeys(context), [], "neither the refused worker nor the review after it may launch");
        },
        "the-refusal-names-the-shape": (context) => {
          assert.match(context.result.error?.message ?? "", /task must be a non-empty string, saw array/u);
          assert.match(context.result.error?.message ?? "", /\[launch-shape:task-not-a-string\]/u);
        },
      },
      expect: { verdict: "PASS" },
    });

    assert.equal(result.execution.outcome, "rejected", "the run ends the way the real machine ends it");
    assert.deepEqual(result.faults, [], "the refusal is not a runner fault: the table describes every launch the script made");
    assert.equal(result.verdict, "PASS");
    assert.deepEqual(
      result.checks.map((check) => [check.name, check.status]),
      [
        ["zero-downstream-dispatch", "passed"],
        ["the-refusal-names-the-shape", "passed"],
      ],
    );
  } finally {
    harness.dispose();
  }
});

test("the same target with a joined task launches worker then review: the control the refusal is measured against", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: WELL_SHAPED_SCRIPT,
      results: [
        { when: { key: "worker" }, return: { ok: true, output: "WORK DELIVERED" } },
        { when: { key: "review" }, return: { ok: true, output: "VERDICT: PASS" } },
      ],
      checks: {
        "both-launches-happen": (context) => {
          assert.deepEqual(launchedKeys(context), ["worker", "review"]);
        },
      },
      expect: { verdict: "PASS" },
    });

    assert.equal(result.execution.outcome, "completed");
    assert.deepEqual(result.faults, []);
    assert.deepEqual(result.result.value, { worker: "WORK DELIVERED", review: "VERDICT: PASS" });
    assert.equal(result.verdict, "PASS");
  } finally {
    harness.dispose();
  }
});

test("a table that describes launches the refusal prevents is reported, not silently dropped", async () => {
  // The refusal makes the target stop before its declared calls; a table that described
  // them is now a contradiction and the runner says so by name. Pinned because the
  // alternative - quietly discarding the unused entries - would hide a target that
  // stopped early for any other reason too.
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: ARRAY_TASK_SCRIPT,
      results: [
        { when: { key: "worker" }, return: { ok: true, output: "WORK DELIVERED" } },
        { when: { key: "review" }, return: { ok: true, output: "VERDICT: PASS" } },
      ],
      checks: {
        // The downstream control: with the shape gate removed, this table lets the worker
        // launch and the review follows it, so this check - and only this check - turns red.
        "zero-downstream-dispatch": (context) => {
          assert.deepEqual(launchedKeys(context), [], "a table that allows the launches must still observe no launch at all");
        },
        "the-refusal-names-the-shape": (context) => {
          assert.match(context.result.error?.message ?? "", /\[launch-shape:task-not-a-string\]/u);
        },
      },
      expect: { verdict: "SIMULATION_ERROR" },
    });

    // Asserted before the boundary facts: the invariant this leg exists for is "no launch
    // happened", and it must be the line that turns red when the gate is removed.
    assert.deepEqual(
      result.checks.map((check) => [check.name, check.status]),
      [
        ["zero-downstream-dispatch", "passed"],
        ["the-refusal-names-the-shape", "passed"],
      ],
    );
    assert.equal(result.execution.outcome, "simulation-error");
    assert.deepEqual(
      result.faults.map((fault) => fault.code),
      ["unconsumed-entry"],
      "the table and the target disagree, and the fault says which side",
    );
    assert.match(result.faults[0]?.message ?? "", /worker@1, review@1/u);
    assert.deepEqual(launchedKeys({ result: result.result, calls: result.calls }), [], "still zero dispatch");
    assert.equal(result.verdict, "SIMULATION_ERROR");
  } finally {
    harness.dispose();
  }
});
