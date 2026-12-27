import test from "node:test";
import assert from "node:assert/strict";
import { delivered, sortedFaultCodes, scenarioHarness } from "./fixtures.ts";

/**
 * Control steps (pi-workflow-simulator#21 item 2, design #3 section 3 / #4 section 3).
 *
 * Three claims live here:
 *
 * 1. A launch referenced by a control step never completes on its own: it settles
 *    only once every start event the step names has happened.
 * 2. An applied step is recorded with the kernel event number that triggered it,
 *    in declaration order - never with a wall-clock timestamp.
 * 3. A contradiction in the control table is a SIMULATION_ERROR that never starts
 *    the kernel, so there is no partial run to interpret.
 */
const ORDER_SCRIPT = [
  "const [a, b] = await runs.all([",
  '  { key: "a", agent: "worker", task: "lane a" },',
  '  { key: "b", agent: "worker", task: "lane b" },',
  "]);",
  "return [a.output, b.output];",
].join("\n");

interface CallLike {
  readonly key: string;
  readonly openedAt: number;
  readonly settledAt: number | null;
  readonly outcome: string;
}

function call(calls: readonly CallLike[], key: string): CallLike {
  const found = calls.find((candidate) => candidate.key === key);
  assert.ok(found, "no call was recorded for " + key);
  return found;
}

test("a controlled launch settles only after every start event its step names", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: ORDER_SCRIPT,
      results: [
        { when: { key: "a" }, return: delivered("A") },
        { when: { key: "b" }, return: delivered("B") },
      ],
      // a starts first, so a step that only needed a would settle it immediately.
      // Naming b as well is what proves the settlement waits for an observable event.
      // b is resolved by its own step because any selector a control field names is
      // controlled (design #3 section 3), so b would otherwise stay pending forever.
      controls: [
        { afterStarted: [{ key: "a" }, { key: "b" }], resolve: { key: "b" } },
        { afterStarted: [{ key: "a" }, { key: "b" }], resolve: { key: "a" } },
      ],
      checks: {
        "a-waited-for-b": ({ calls }) => {
          const a = call(calls, "a");
          assert.notEqual(a.settledAt, null, "the step must settle a");
          assert.ok(
            (a.settledAt as number) > call(calls, "b").openedAt,
            "a settled at " + String(a.settledAt) + ", before b started at " + call(calls, "b").openedAt,
          );
        },
        "both-settled": ({ calls }) => assert.deepEqual(calls.map((entry) => entry.outcome), ["fulfilled", "fulfilled"]),
      },
    });

    assert.equal(result.verdict, "PASS", JSON.stringify(result.faults));
    assert.deepEqual(result.expectation, { matched: true, expectedVerdict: "PASS", failedChecks: [] });
    assert.deepEqual(
      result.controls.map((control) => [control.index, control.kind, control.targets, control.at]),
      [
        [0, "resolve", ["b@1"], call(result.calls, "b").openedAt],
        [1, "resolve", ["a@1"], call(result.calls, "b").openedAt],
      ],
      "both steps are dated by the event that enabled them, not by a clock",
    );
  } finally {
    harness.dispose();
  }
});

test("applied steps keep their declaration order and share the trigger event", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: ORDER_SCRIPT,
      results: [
        { when: { key: "a" }, return: delivered("A") },
        { when: { key: "b" }, return: delivered("B") },
      ],
      controls: [
        { afterStarted: [{ key: "b" }], resolve: { key: "b" } },
        { afterStarted: [{ key: "b" }], resolve: { key: "a" } },
      ],
    });

    assert.equal(result.verdict, "PASS", JSON.stringify(result.faults));
    const trigger = call(result.calls, "b").openedAt;
    assert.deepEqual(
      result.controls.map((control) => [control.index, control.targets, control.at]),
      [
        [0, ["b@1"], trigger],
        [1, ["a@1"], trigger],
      ],
      "both steps fire on the same start event, recorded in declaration order",
    );
    assert.deepEqual(
      result.calls.map((entry) => entry.outcome),
      ["fulfilled", "fulfilled"],
      "the kernel really served both settlements",
    );
  } finally {
    harness.dispose();
  }
});

test("a control step that names a launch with no result entry never starts a run", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: ORDER_SCRIPT,
      results: [{ when: { key: "a" }, return: delivered("A") }],
      controls: [{ resolve: { key: "ghost" } }],
    });

    assert.equal(result.verdict, "SIMULATION_ERROR");
    assert.deepEqual(sortedFaultCodes(result), ["control-target-missing"]);
    assert.match(result.faults[0]?.message ?? "", /ghost@1/u);
    assert.equal(result.kernel, null, "a contradictory control table is refused before the kernel runs");
    assert.deepEqual(result.calls, []);
    assert.equal(result.execution.outcome, "simulation-error");
  } finally {
    harness.dispose();
  }
});

test("two control steps resolving the same launch are a contradiction", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: ORDER_SCRIPT,
      results: [{ when: { key: "a" }, return: delivered("A") }],
      controls: [
        { resolve: { key: "a" } },
        { afterStarted: [{ key: "a" }], resolve: { key: "a", occurrence: 1 } },
      ],
    });

    assert.equal(result.verdict, "SIMULATION_ERROR");
    assert.deepEqual(sortedFaultCodes(result), ["control-duplicate-target"]);
    assert.match(result.faults[0]?.message ?? "", /a@1/u);
    assert.equal(result.kernel, null);
  } finally {
    harness.dispose();
  }
});

test("a control step whose precondition never happens is reported, not ignored", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: 'const only = await runs.run("a", { agent: "worker", task: "single launch" });\nreturn only.output;',
      results: [
        { when: { key: "a" }, return: delivered("A") },
        { when: { key: "b" }, return: delivered("B") },
      ],
      // b is declared but the script never launches it, so this step can never fire.
      controls: [{ afterStarted: [{ key: "b" }], resolve: { key: "b" } }],
    });

    assert.equal(result.verdict, "SIMULATION_ERROR");
    assert.deepEqual(sortedFaultCodes(result), ["control-unfired", "unconsumed-entry"]);
    const messages = result.faults.map((fault) => fault.message).join("\n");
    assert.match(messages, /b@1/u);
    assert.match(messages, /controls\[0\]/u, "the fault names the step, not just the selector");
  } finally {
    harness.dispose();
  }
});
