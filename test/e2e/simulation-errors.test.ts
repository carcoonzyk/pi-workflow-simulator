import test from "node:test";
import assert from "node:assert/strict";
import { isRecord } from "../../src/contracts/primitives.ts";
import { validateScenario } from "../../src/cli/validate.ts";
import { ScenarioTableError } from "../../src/scenario/errors.ts";
import { composeVerdict } from "../../src/scenario/verdict.ts";
import { createLaunchEngine } from "../../src/scenario/launch-engine.ts";
import { prepareScenarioData } from "../../src/scenario/data.ts";
import { ERROR_CHECK_NAMES } from "../scenarios/errors/definition.ts";
import { DRAFT_SINGLE, makeV2Fixture } from "../report/v2-fixtures.ts";
import { runLeg } from "./harness.ts";
import { ERROR_LEGS, REPEAT_KEY_CONTROL } from "./registry.ts";

/**
 * Scenario-data defects are SIMULATION_ERROR, never VIOLATION (#23 item 3).
 *
 * Two of the four named defects are reachable through a real scenario module and are
 * proven end to end here (`unknown-call`, `unconsumed-entry`), plus the table-shape
 * cousin `duplicate-entry` that the preflight cannot see. The other two need a
 * different proof and get one:
 *
 * - `duplicate-match` cannot be reached through a script at all - the kernel refuses a
 *   repeated key before any second launch - so it is proven at the engine seam *and*
 *   the reachability limit is proven by the `repeat-key-control` leg;
 * - a malformed entry (`invalid-entry`) is refused by the preflight before a run can
 *   start, and the same `ScenarioTableError` path is what turns `duplicate-entry` into
 *   a SIMULATION_ERROR report.
 */
test("unknown-call, unconsumed-entry and duplicate-entry compose SIMULATION_ERROR", async () => {
  for (const leg of ERROR_LEGS) {
    const result = await runLeg(leg.file, leg.definition);
    assert.equal(result.verdict, "SIMULATION_ERROR", `${leg.id}: scenario-data defects are not behavioural violations`);
    assert.notEqual(result.verdict, "VIOLATION", `${leg.id}: a broken table must not be blamed on the workflow`);
    assert.deepEqual(result.faults.map((fault) => fault.code), [leg.fault], `${leg.id}: the fault names the defect`);
    assert.equal(result.execution.outcome, "simulation-error");
    assert.equal(result.expectation.matched, true, `${leg.id}: the scenario predicts the runner fault`);
  }
});

test("a passing scenario check cannot mask a runner fault", async () => {
  const leg = ERROR_LEGS.find((entry) => entry.id === "unconsumed-entry");
  assert.ok(leg !== undefined);
  const result = await runLeg(leg.file, leg.definition);
  assert.deepEqual(
    result.checks.map((check) => [check.name, check.status]),
    [[ERROR_CHECK_NAMES.describedLaunchSucceeded, "passed"]],
    "the scenario's own assertion really passed",
  );
  assert.equal(result.result.value, "E2E_SINGLE_LAUNCH_OUTPUT", "the target itself really succeeded");
  assert.equal(result.kernel?.outcome, "completed", "the kernel completed; the fault is the runner's census");
  assert.equal(result.verdict, "SIMULATION_ERROR");
});

test("the unknown launch is refused by name and the refusal is preserved", async () => {
  const leg = ERROR_LEGS.find((entry) => entry.id === "unknown-call");
  assert.ok(leg !== undefined);
  const result = await runLeg(leg.file, leg.definition);
  assert.deepEqual(
    result.calls.map((call) => [call.key, call.occurrence, call.outcome]),
    [["ghost", 1, "rejected"]],
    "the refused launch is still visible evidence",
  );
  assert.match(result.result.error?.message ?? "", /no result table entry for 'ghost@1'/u);
});

test("duplicate-match is a table fault that composes SIMULATION_ERROR", async () => {
  const { table, plan } = prepareScenarioData(
    [{ when: { key: "a" }, return: { ok: true, output: "ONLY ONCE" } }],
    [],
  );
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
  await assert.rejects(engine.launch(request, new AbortController().signal), /was already consumed/u);

  assert.deepEqual(engine.faults().map((fault) => fault.code), ["duplicate-match"]);
  assert.equal(
    composeVerdict({ faults: engine.faults(), kernelOutcome: "rejected", unsupportedCount: 0, checks: [] }),
    "SIMULATION_ERROR",
    "a runner fault outranks the rejected run it caused",
  );
});

test("a script cannot reach duplicate-match: the kernel refuses the repeat before any second launch", async () => {
  const result = await runLeg(REPEAT_KEY_CONTROL.file, REPEAT_KEY_CONTROL.definition);
  assert.deepEqual(result.calls.map((call) => `${call.key}@${call.occurrence}`), ["lane-a@1"]);
  assert.deepEqual(result.faults, [], "the refusal is a kernel fact; no table fault was invented");
  const value = result.result.value;
  assert.ok(isRecord(value), `the target returned no record, saw ${typeof value}`);
  assert.match(String(value["second"]), /Duplicate workflow key 'lane-a' used with incompatible launch params/u);
  assert.equal(result.verdict, "PASS", "the control leg asserts the kernel refusal as a normal fact");
});

test("a malformed entry is refused before any run, and the table seam keeps the SIMULATION_ERROR path", async () => {
  // The retired module loader refused this shape when it imported the module
  // (`defineScenario` answered "takes exactly one of return/throw"). With the loader
  // gone (pi-workflow-simulator#68) the refusal moved to where the bytes now arrive:
  // the A1 schema, before a ScenarioDefinition exists at all.
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single({ results: [{ when: { key: "lane-a" } }] }));
    const outcome = validateScenario({
      scenarioPath: fixture.base.pathOf(DRAFT_SINGLE),
      cwd: fixture.base.cwd,
      packageRoot: fixture.packageRoot,
    });
    assert.equal(outcome.status, "invalid", "a result entry with neither return nor throw is refused");
    assert.ok(
      outcome.issues.some((issue) => issue.pointer.startsWith("/results/0")),
      "the refusal names the offending entry: " + JSON.stringify(outcome.issues),
    );
  } finally {
    fixture.dispose();
  }

  // Defence in depth: the table consumer keeps its own guard for the same shape.
  assert.throws(
    () => prepareScenarioData([{ when: { key: "lane-a" } } as never], []),
    (error: unknown) => error instanceof ScenarioTableError && error.code === "invalid-entry",
  );

  // Every ScenarioTableError takes the same runner path: no kernel, SIMULATION_ERROR.
  const duplicate = ERROR_LEGS.find((entry) => entry.id === "duplicate-entry");
  assert.ok(duplicate !== undefined);
  const result = await runLeg(duplicate.file, duplicate.definition);
  assert.equal(result.kernel, null, "a refused table never reaches the kernel");
  assert.deepEqual(result.calls, []);
  assert.equal(result.verdict, "SIMULATION_ERROR");
  assert.equal(result.expectation.matched, true, "a refused table still produces a report-worthy verdict");
});
