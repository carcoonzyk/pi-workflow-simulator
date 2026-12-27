/**
 * Run-level control targets (C1, pi-workflow-simulator#24 / defect #26).
 *
 * A `stop` or `timeout` step has no `resolve` target, and the launch engine used
 * to record `targets: []` for it. ReportV1 requires every applied control step to
 * name at least one `key@occurrence` target, so any run that ended this way could
 * not be turned into a report at all: `simulate()` returned
 * `report-failed` / exit 4 with `artifacts: null` (the whole R5 capability area).
 *
 * The step acts on exactly the launches that are **still unsettled when it fires** -
 * the pending work it abandons - so that is what it records. A run-level step that
 * fires with nothing pending is a contradiction (it claims to end work that had
 * already finished) and is a runner fault (`control-target-missing`), never an
 * empty-target record.
 *
 * Three levels, because each one can be right while the next is broken: the engine
 * record, the runner projection, and the report a real `simulate()` lands.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { delivered, scenarioHarness } from "./fixtures.ts";
import { createLaunchEngine } from "../../src/scenario/launch-engine.ts";
import { prepareScenarioData } from "../../src/scenario/data.ts";
import { simulateJson } from "../../src/cli/json-simulation.ts";
// The R5 lane keys are part of the published carrier
// (scenarios/catalog/interrupted-run-ledger/interrupt-ledger.pack.json); the legacy
// TypeScript definition that used to export them is gone (#63).
const R5_COMPLETED_LANE = "lane-a";
const R5_INTERRUPTED_LANE = "lane-b";
import { renderAgentFile } from "../agents/fixtures.ts";

const SIGNAL = new AbortController().signal;

/** The kernel's launch request shape; the engine only reads key/occurrence here. */
function request(key: string, task: string) {
  return { callId: `call-${key}`, key, params: { agent: "worker", task }, occurrence: 1, reused: false };
}

/** The production engine over a bare table; `endRun` is the test's own recorder. */
function engineOf(
  results: readonly { readonly when: { readonly key: string }; readonly return?: unknown }[],
  controls: readonly Record<string, unknown>[],
  endRun: (error: Error) => void,
  eventNumber = 7,
) {
  const { table, plan } = prepareScenarioData(results as never, controls as never);
  return createLaunchEngine({ table, steps: plan.steps, eventNumber: () => eventNumber, endRun });
}

test("a stop records the launches it abandons, not an empty target list", async () => {
  const ended: Error[] = [];
  const engine = engineOf(
    [
      { when: { key: "a" }, return: delivered("A") },
      { when: { key: "b" }, return: delivered("B") },
    ],
    [
      { afterStarted: [{ key: "a" }], resolve: { key: "a" } },
      { afterStarted: [{ key: "a" }, { key: "b" }], stop: "operator stopped the run" },
    ],
    (error) => ended.push(error),
  );

  const settled = engine.launch(request("a", "settles"), SIGNAL);
  const interrupted = engine.launch(request("b", "stays pending"), SIGNAL);
  void interrupted;

  assert.deepEqual(
    engine.controls(),
    [
      { index: 0, kind: "resolve", targets: ["a@1"], at: 7 },
      { index: 1, kind: "stop", targets: ["b@1"], at: 7 },
    ],
    "the run-level step must name the one launch that was still unsettled when it fired",
  );
  assert.deepEqual(await settled, { status: "fulfilled", result: delivered("A") });
  assert.equal(ended.length, 1, "the step ended the run exactly once");
  assert.match(ended[0]?.message ?? "", /operator stopped the run/u);
});

for (const ending of [{ timeout: true }, { stop: "no pending work to end" }] as const) {
  test(`a run-level ${"timeout" in ending ? "timeout" : "stop"} step with nothing pending is a runner fault`, async () => {
    const engine = engineOf([{ when: { key: "a" }, return: delivered("A") }], [{ ...ending }], () => {});

    await assert.rejects(
      engine.launch(request("a", "already finished when the step fires"), SIGNAL),
      /no launch was still unsettled/u,
      "an end step that fires on finished work contradicts the table; it must not produce an empty-target record",
    );
    assert.deepEqual(
      engine.faults().map((fault) => fault.code),
      ["control-target-missing"],
      "the contradiction is a runner fault (SIMULATION_ERROR), not a verdict about the target",
    );
    assert.deepEqual(engine.controls(), [], "a refused step applies no record at all");
  });
}

test("the runner projects the pending launch into the control record", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: [
        "const [a, b] = await runs.all([",
        '  { key: "a", agent: "worker", task: "settles" },',
        '  { key: "b", agent: "worker", task: "stays pending" },',
        "]);",
        "return [a.output, b.output];",
      ].join("\n"),
      results: [
        { when: { key: "a" }, return: delivered("DONE") },
        { when: { key: "b" }, return: delivered("NEVER REACHED") },
      ],
      controls: [
        { afterStarted: [{ key: "b" }], resolve: { key: "a" } },
        { afterStarted: [{ key: "a" }, { key: "b" }], stop: "operator stopped the run" },
      ],
      checks: { "run-was-stopped": ({ result: view }) => assert.equal(view.outcome, "rejected") },
      expect: { verdict: "PASS" },
    });

    assert.equal(result.verdict, "PASS", JSON.stringify(result.faults));
    assert.deepEqual(
      result.controls.map((control) => [control.kind, control.targets]),
      [
        ["resolve", ["a@1"]],
        ["stop", ["b@1"]],
      ],
      "the interrupted launch is the pending one, in the record the report is built from",
    );
  } finally {
    harness.dispose();
  }
});

/**
 * The report a real `simulate()` lands for every R5 leg: this is the path that was
 * broken (report-failed, exit 4, no artifacts), so it is the one that must stay
 * green.
 */
const R5_LEGS = ["stop-ledger", "stop-no-ledger", "timeout-ledger", "timeout-no-ledger"] as const;
const REPO_ROOT = join(import.meta.dirname, "..", "..");

test("every R5 leg lands a report whose control record names the pending launch", async () => {
  const root = mkdtempSync("/mnt/tmp/pws-control-targets-");
  try {
    const project = join(root, "project");
    const homeDir = join(root, "home");
    mkdirSync(join(project, ".pi", "agents"), { recursive: true });
    mkdirSync(homeDir, { recursive: true });
    for (const name of ["worker", "reviewer", "oracle"]) {
      writeFileSync(
        join(project, ".pi", "agents", `${name}.md`),
        renderAgentFile([["name", name], ["description", `${name} role for the control-target regression.`]]),
      );
    }

    // The R5 legs are published catalog cases now (#63); the regression is about the
    // control record the production pipeline writes, so it runs them the same way the
    // CLI does.
    const R5_CARRIERS: Readonly<Record<string, string>> = {
      "stop-ledger": "interrupt-ledger.pack.json",
      "timeout-ledger": "interrupt-ledger.pack.json",
      "stop-no-ledger": "interrupt-no-ledger.pack.json",
      "timeout-no-ledger": "interrupt-no-ledger.pack.json",
    };
    for (const leg of R5_LEGS) {
      const outcome = await simulateJson({
        scenarioPath: join(REPO_ROOT, "scenarios", "catalog", "interrupted-run-ledger", R5_CARRIERS[leg] as string),
        caseName: leg,
        cwd: project,
        homeDir,
        env: {},
        artifactsRoot: join(root, "runs"),
        runId: `control-targets-${leg}`,
        watchdogMs: 20_000,
      });

      assert.equal(outcome.outcomeCategory, "expectation-matched", `${leg}: ${outcome.message}`);
      assert.equal(outcome.exitCode, 0, `${leg} must be an ordinary expectation match`);
      assert.ok(outcome.artifacts !== null, `${leg} must land a report instead of report-failed`);

      const report = JSON.parse(readFileSync(outcome.artifacts.reportPath, "utf8")) as {
        readonly controls: readonly { readonly kind: string; readonly targets: readonly string[] }[];
      };
      const ending = report.controls.at(-1);
      assert.ok(ending !== undefined, `${leg} must record the ending step`);
      assert.ok(ending.kind === "stop" || ending.kind === "timeout", `${leg}: ending kind is ${ending.kind}`);
      assert.deepEqual(
        ending.targets,
        [`${R5_INTERRUPTED_LANE}@1`],
        `${leg}: the ending step acts on the launch that was still in flight`,
      );
      assert.deepEqual(
        report.controls[0]?.targets,
        [`${R5_COMPLETED_LANE}@1`],
        `${leg}: the resolve step still names the launch it settled`,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
