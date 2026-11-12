import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel } from "../../src/kernel/index.ts";
import { PreflightRefusedError } from "../../src/preflight/index.ts";
import { runScenario } from "../../src/scenario/index.ts";
import type { LaunchChildResult } from "../../src/contracts/launch.ts";
import { tableLaunch, type TableEntry } from "../support/table-launch.ts";
import { engineLeg } from "../support/launch-table.ts";
import { projectRun } from "../differential/harness.ts";
import { delivered, scenarioHarness } from "./fixtures.ts";

/**
 * The runner as a single seam (pi-workflow-simulator#21 items 1, 2 and 4).
 *
 * Three things are proven here that no per-category case can prove alone:
 *
 * - a failed preflight produces no verdict at all (design #7 section 2);
 * - the public projection keeps the raw call, the actual launch occurrence and
 *   the kernel's own fingerprint reuse linked (design #4 section 2);
 * - the production launch engine reproduces A3's reference table leg exactly,
 *   so the engine is measured against a second implementation instead of
 *   against its own log.
 */

test("a failed preflight refuses the run instead of producing a verdict", async () => {
  const harness = scenarioHarness();
  try {
    harness.fixture.writeTarget('const a = await runs.run("a", { agent: "worker", task: "seen" });\nreturn a.output;');
    const staleModule = harness.fixture.definition({
      results: [{ when: { key: "a" }, return: delivered("OUT") }],
      expect: { verdict: "PASS" },
    });
    // The bytes change after the scenario recorded its digest.
    harness.fixture.writeTarget('const a = await runs.run("a", { agent: "worker", task: "changed" });\nreturn a.output;');

    await assert.rejects(
      runScenario({
        scenarioPath: harness.fixture.scenarioPath,
        cwd: harness.fixture.cwd,
        homeDir: harness.fixture.homeDir,
        env: harness.fixture.env,
        definition: staleModule,
      }),
      (error: unknown) => {
        assert.ok(error instanceof PreflightRefusedError, "a refused preflight is not a verdict");
        assert.deepEqual(error.errors.map((entry) => entry.kind), ["target"]);
        return true;
      },
    );
  } finally {
    harness.dispose();
  }
});

test("raw calls, actual launches and kernel reuse stay linked in the public projection", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: [
        'const first = await runs.run("k", { agent: "worker", task: "identical task" });',
        'const second = await runs.run("k", { agent: "worker", task: "identical task" });',
        "return [first.output, second.output];",
      ].join("\n"),
      results: [{ when: { key: "k" }, return: delivered("OUT") }],
    });

    assert.equal(result.verdict, "PASS", JSON.stringify(result.faults));
    assert.equal(result.calls.length, 1, "the second raw call was served by the first launch");
    assert.equal(result.rawCalls.length, 2);
    const [launch] = result.calls;
    assert.ok(launch);
    assert.equal(launch.occurrence, 1);
    assert.equal(launch.outcome, "fulfilled");
    assert.equal(launch.params.task, "identical task", "params are the ones the kernel handed over");
    assert.ok(launch.settledAt !== null && launch.settledAt > launch.openedAt);
    assert.deepEqual(
      result.rawCalls.map((raw) => [raw.key, raw.reused, raw.launchCallId, raw.occurrence]),
      [
        ["k", false, launch.callId, 1],
        ["k", true, launch.callId, 1],
      ],
      "both raw calls name the launch that answered them, and only the second is a reuse",
    );
  } finally {
    harness.dispose();
  }
});

test("params.resume is passed through verbatim inside one run", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: 'const resumed = await runs.run("a", { resume: "  run-keep-verbatim  ", task: "continue" });\nreturn resumed.output;',
      results: [{ when: { key: "a" }, return: delivered("RESUMED") }],
    });

    assert.equal(result.verdict, "PASS", JSON.stringify(result.faults));
    assert.equal(
      result.calls[0]?.params.resume,
      "  run-keep-verbatim  ",
      "the simulator neither trims nor rewrites a retained run id",
    );
  } finally {
    harness.dispose();
  }
});

test("the production engine reproduces A3's reference table leg event for event", async () => {
  const script = [
    "const [a, b] = await runs.all([",
    '  { key: "a", agent: "worker", task: "lane a" },',
    '  { key: "b", agent: "worker", task: "lane b" },',
    "]);",
    "emit({ done: [a.output, b.output] });",
    "return [a.output, b.output];",
  ].join("\n");
  const entries: TableEntry[] = [
    { when: { key: "a" }, return: { ok: true, output: "A" } },
    { when: { key: "b" }, return: { ok: true, output: "B" } },
  ];

  const reference = tableLaunch(entries);
  const referenceRun = await createSimulationKernel({ script, launch: reference.launch }).run();

  const production = engineLeg(entries.map((entry) => ({
    when: entry.when,
    return: entry.return as LaunchChildResult,
  })));
  const productionRun = await createSimulationKernel({ script, launch: production.launch }).run();

  assert.deepEqual(
    projectRun(productionRun),
    projectRun(referenceRun),
    "the scenario engine must reproduce every observable fact of the reference leg",
  );
  assert.deepEqual(production.engine.faults(), []);
  assert.deepEqual(reference.outstanding(), []);
});

test("a pending launch is never projected as a success or a failure", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: [
        'const held = await runs.run("held", { agent: "worker", task: "kept open" });',
        "return held.output;",
      ].join("\n"),
      results: [{ when: { key: "held" }, return: delivered("NEVER") }],
      // A scenario stop once the launch has started: the run ends deterministically
      // and the pending launch is the evidence, with no wall-clock wait involved.
      controls: [{ afterStarted: [{ key: "held" }], stop: "nothing left to wait for" }],
    });

    assert.deepEqual(
      result.calls.map((call) => [call.key, call.outcome, call.settledAt, "result" in call]),
      [["held", "pending", null, false]],
      "a pending call carries no settlement event and no result",
    );
    assert.equal(result.execution.partial, false, "nothing settled, so the run is not partial");
  } finally {
    harness.dispose();
  }
});
