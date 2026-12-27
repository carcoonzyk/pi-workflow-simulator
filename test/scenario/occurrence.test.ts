import test from "node:test";
import assert from "node:assert/strict";
import { createLaunchEngine } from "../../src/scenario/launch-engine.ts";
import { prepareScenarioData } from "../../src/scenario/data.ts";
import type { ControlStep, ResultEntry } from "../../src/contracts/scenario.ts";
import type { LaunchOutcome, LaunchRequest } from "../../src/contracts/launch.ts";
import { delivered, scenarioHarness } from "./fixtures.ts";

/**
 * The occurrence half of the launch identity (pi-workflow-simulator#21 item 2,
 * design #4 section 2: matching is `{ key, occurrence }` of the *actual* launch).
 *
 * The kernel refuses a second launch of an incompatible duplicate key before it
 * reaches the launch adapter, so an end-to-end scenario only ever shows occurrence
 * 1 - the router below is the seam where occurrence 2 becomes observable at all.
 * That is exactly why these cases live here: a table entry, a control selector and
 * a launch request are three independent spellings of one identity, and the engine
 * must agree with the other two about which entry answers which launch.
 */
function request(key: string, occurrence: number): LaunchRequest {
  return { callId: `${key}-${occurrence}`, key, params: { agent: "worker", task: `${key} delivery ${occurrence}` }, occurrence, reused: false };
}

function engineFor(results: readonly ResultEntry[], controls: readonly ControlStep[] = [], seq: () => number = () => 0) {
  const { table, plan } = prepareScenarioData(results, controls);
  const engine = createLaunchEngine({
    table,
    steps: plan.steps,
    eventNumber: seq,
    endRun: (error) => {
      throw error;
    },
  });
  return { table, plan, engine };
}

function outputOf(outcome: LaunchOutcome): string {
  if (outcome.status !== "fulfilled") {
    assert.fail(`expected a delivered child, got ${outcome.status}`);
  }
  return outcome.result.output;
}

test("each occurrence of a key is answered by its own result entry", async () => {
  const { table, engine } = engineFor([
    { when: { key: "a", occurrence: 1 }, return: delivered("ONE") },
    { when: { key: "a", occurrence: 2 }, return: delivered("TWO") },
  ]);
  const signal = new AbortController().signal;

  assert.equal(outputOf(await engine.launch(request("a", 1), signal)), "ONE");
  assert.equal(outputOf(await engine.launch(request("a", 2), signal)), "TWO");
  assert.deepEqual(engine.faults(), [], "both launches matched their own entry");
  assert.deepEqual(table.outstanding(), []);
});

test("the second occurrence alone is answered from its own entry", async () => {
  const { engine } = engineFor([{ when: { key: "a", occurrence: 2 }, return: delivered("SECOND") }]);

  const outcome = await engine.launch(request("a", 2), new AbortController().signal);
  assert.equal(outputOf(outcome), "SECOND");
  assert.deepEqual(engine.faults(), []);
});

test("a launch whose occurrence the table never describes is not answered by occurrence 1", async () => {
  const { table, engine } = engineFor([{ when: { key: "a" }, return: delivered("ONE") }]);

  await assert.rejects(
    engine.launch(request("a", 2), new AbortController().signal),
    /no result table entry for 'a@2'/u,
    "the entry declared for the first launch must not answer the second one",
  );
  assert.deepEqual(engine.faults().map((fault) => fault.code), ["unknown-call"]);
  assert.deepEqual(table.outstanding(), ["a@1"], "the first entry is still waiting for the first launch");
});

test("a control step naming the second occurrence settles the second launch", async () => {
  let seq = 0;
  const { engine } = engineFor(
    [
      { when: { key: "a", occurrence: 1 }, return: delivered("ONE") },
      { when: { key: "a", occurrence: 2 }, return: delivered("TWO") },
    ],
    // The selector a control field names is controlled, so this step owns the
    // second launch; occurrence 1 is not named anywhere and completes on its own.
    [{ afterStarted: [{ key: "a", occurrence: 2 }], resolve: { key: "a", occurrence: 2 } }],
    () => seq,
  );
  const signal = new AbortController().signal;

  assert.equal(outputOf(await engine.launch(request("a", 1), signal)), "ONE");
  seq = 7;
  assert.equal(outputOf(await engine.launch(request("a", 2), signal)), "TWO", "the step must settle the second launch");
  assert.deepEqual(engine.controls().map((control) => [control.kind, control.targets, control.at]), [
    ["resolve", ["a@2"], 7],
  ]);
  assert.deepEqual(engine.faults(), []);
});

test("the router's key domain is pre-validated, so the normalizer cannot refuse a real launch", async () => {
  // The router hands the request straight to selectorOf, which rejects an empty or
  // malformed key. That is safe only because no such request can exist: preflight
  // validates the script's static run keys before the scenario data is read, and
  // the kernel bridge numbers occurrences from 1. Pinning the first half here means
  // a loosened kernel/preflight key rule shows up as this failure, not as a raw
  // ScenarioTableError thrown out of the launch adapter mid-run.
  const harness = scenarioHarness();
  try {
    await assert.rejects(
      harness.run({
        script: 'const child = await runs.run("bad key", { agent: "worker", task: "unreachable" });\nreturn child.output;',
        results: [],
      }),
      /runs\.run key must be 1-128 characters/u,
    );
  } finally {
    harness.dispose();
  }
});

test("every selector consumer spells the identity the same way", async () => {
  // The expectation below is written out, not produced by selectorOf: this is a
  // census of the three producers against one hand-written spelling, so it cannot
  // pass by agreeing with itself.
  const results: readonly ResultEntry[] = [{ when: { key: "a", occurrence: 2 }, return: delivered("SECOND") }];
  const controls: readonly ControlStep[] = [
    { afterStarted: [{ key: "a", occurrence: 2 }], resolve: { key: "a", occurrence: 2 } },
  ];
  const { table, plan, engine } = engineFor(results, controls);

  // 1. the table's declared selectors (createResultTable -> selectorOf).
  assert.deepEqual(table.records().map((record) => record.selector), ["a@2"]);
  // 2. the control plan's selectors (parseControlSteps -> selectorOf), both the
  //    precondition and the resolve target, plus the controlled set it derives.
  assert.deepEqual(plan.steps.map((step) => [step.afterStarted, step.target]), [[["a@2"], "a@2"]]);
  assert.deepEqual([...plan.controlled], ["a@2"]);
  // 3. the launch router, observed through the entry it actually answered.
  assert.equal(outputOf(await engine.launch(request("a", 2), new AbortController().signal)), "SECOND");
  assert.deepEqual(engine.controls().map((control) => control.targets), [["a@2"]], "the step matched the routed launch");
  assert.deepEqual(engine.faults(), []);
});
