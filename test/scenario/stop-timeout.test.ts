import test from "node:test";
import assert from "node:assert/strict";
import { delivered, faultCodes, scenarioHarness } from "./fixtures.ts";

/**
 * Stop, timeout and the watchdog (pi-workflow-simulator#21 item 2, design #4
 * section 3, R5 in design #6 section 3).
 *
 * The run is ended by an *observable event* - never by a wall clock - and the
 * evidence it leaves behind is the point: a settled result survives, a pending
 * one stays pending, and the target's own rejection does not decide the verdict.
 * Only the checks do.
 */
const SCRIPT = [
  "const [a, b] = await runs.all([",
  '  { key: "a", agent: "worker", task: "settles" },',
  '  { key: "b", agent: "worker", task: "stays pending" },',
  "]);",
  "return [a.output, b.output];",
].join("\n");

/**
 * `a` is resolved by a step, `b` is kept controlled by a step that can never
 * fire, and the run-level step fires once both launches have started.
 */
function controls(ending: { readonly stop: string } | { readonly timeout: true }) {
  return [
    { afterStarted: [{ key: "a" }], resolve: { key: "a" } },
    { afterStarted: [{ key: "never" }], resolve: { key: "b" } },
    { afterStarted: [{ key: "a" }, { key: "b" }], ...ending },
  ];
}

const RESULTS = [
  { when: { key: "a" }, return: delivered("DONE") },
  { when: { key: "b" }, return: delivered("NOT REACHED") },
  { when: { key: "never" }, return: delivered("NEVER") },
];

test("a stop keeps the settled result and the pending launch, and the checks judge it", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: SCRIPT,
      results: RESULTS,
      controls: controls({ stop: "operator stopped the run" }),
      checks: {
        "run-was-stopped": ({ result: view }) => assert.equal(view.outcome, "rejected"),
        "completed-work-survives": ({ calls }) =>
          assert.deepEqual(calls.map((call) => [call.key, call.outcome]), [
            ["a", "fulfilled"],
            ["b", "pending"],
          ]),
      },
      expect: { verdict: "PASS" },
    });

    assert.equal(result.verdict, "PASS", JSON.stringify(result.faults));
    assert.equal(result.execution.outcome, "rejected", "an aborted run is rejected, not a violation");
    assert.equal(result.execution.failureKind, null, "an abort carries no kernel failure kind");
    assert.equal(result.execution.partial, true);
    assert.deepEqual(
      result.controls.map((control) => [control.kind, control.targets]),
      [
        ["resolve", ["a@1"]],
        // The step ended the run while the second launch was still in flight: that
        // launch is what it acted on (an empty target list cannot be published).
        ["stop", ["b@1"]],
      ],
    );
    assert.deepEqual(result.faults, [], "a scenario-ended run has no pending-work fault");
  } finally {
    harness.dispose();
  }
});

test("a timeout ends the run through the kernel's timeout failure shape", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: SCRIPT,
      results: RESULTS,
      controls: controls({ timeout: true }),
      checks: {
        "timed-out": ({ result: view }) => {
          assert.equal(view.outcome, "rejected");
          assert.match(view.error?.message ?? "", /Scenario timeout fired by controls\[2\]/u);
        },
      },
      expect: { verdict: "PASS" },
    });

    assert.equal(result.verdict, "PASS", JSON.stringify(result.faults));
    assert.equal(result.execution.outcome, "rejected", "a scenario timeout is not the runner's own fault");
    assert.equal(result.execution.failureKind, "timeout", "the kernel's own timeout failure kind survives");
    assert.equal(result.execution.partial, true);
    assert.equal(result.kernel?.error?.kind, "timeout");
    assert.deepEqual(
      result.calls.map((call) => [call.key, call.outcome]),
      [
        ["a", "fulfilled"],
        ["b", "pending"],
      ],
    );
  } finally {
    harness.dispose();
  }
});

test("a scenario that can never make progress trips the watchdog as a runner fault", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      watchdogMs: 300,
      script: 'const a = await runs.run("a", { agent: "worker", task: "controlled forever" });\nreturn a.output;',
      results: [
        { when: { key: "a" }, return: delivered("NEVER") },
        { when: { key: "never" }, return: delivered("NEVER") },
      ],
      // `a` is controlled by a step whose precondition never happens, so the run
      // waits on itself. Only the watchdog can end it, and that is a runner fault.
      controls: [{ afterStarted: [{ key: "never" }], resolve: { key: "a" } }],
    });

    assert.equal(result.verdict, "SIMULATION_ERROR");
    assert.deepEqual(faultCodes(result), ["watchdog"]);
    assert.equal(result.kernel?.error?.kind, "timeout", "the kernel names the budget that fired");
    assert.deepEqual(
      result.calls.map((call) => [call.key, call.outcome, call.settledAt]),
      [["a", "pending", null]],
      "the watchdog must not rewrite the pending launch",
    );
    assert.equal(result.execution.outcome, "simulation-error");
  } finally {
    harness.dispose();
  }
});
