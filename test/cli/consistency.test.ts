import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { relative } from "node:path";
import { runCli } from "../../src/cli/index.ts";
import { createSimulateWorkflowTool } from "../../src/extension/index.ts";
import type { SimulationOutcome } from "../../src/report/index.ts";
import { DEMO_PASS_SCENARIO, DEMO_VIOLATION_SCENARIO, makeDeliveryFixture, type DeliveryFixture } from "./fixtures/index.ts";

/**
 * CLI and Codemode tool are the same pipeline (pi-workflow-simulator#20 item 4,
 * design #7 section 2).
 *
 * The claim "same scenario, same verdict" is checked on the *products*: the
 * structured outcome, the report body, the trace bytes and the artifact structure -
 * not on a shared function name. Two adapters that drifted would still agree on a
 * shared import and disagree here.
 */
interface Run {
  readonly outcome: SimulationOutcome;
  readonly cliExitCode: number;
}

async function viaCli(fixture: DeliveryFixture, scenario: string): Promise<Run> {
  const result = await runCli({
    argv: ["run", scenario, "--cwd", fixture.cwd],
    env: fixture.env,
    homeDir: fixture.homeDir,
    io: { write: () => undefined, writeError: () => undefined },
  });
  assert.ok(result.outcome, "the CLI must produce an outcome for a loadable scenario");
  return { outcome: result.outcome, cliExitCode: result.exitCode };
}

/** The registered tool, with this fixture's own agent-discovery environment. */
function toolFor(fixture: DeliveryFixture) {
  return createSimulateWorkflowTool({ env: fixture.env, homeDir: fixture.homeDir });
}

async function viaTool(fixture: DeliveryFixture, scenario: string): Promise<Run> {
  const result = await toolFor(fixture).execute(
    "tool-call-1",
    { scenario, context: { cwd: fixture.cwd } },
    undefined,
    undefined,
    undefined,
  );
  const structured = result.structuredContent as {
    readonly outcomeCategory: SimulationOutcome["outcomeCategory"];
    readonly exitCode: number;
    readonly artifacts: SimulationOutcome["artifacts"];
  };
  assert.equal(typeof structured.exitCode, "number");
  // The tool returns the same outcome shape; the adapter is the only difference.
  const outcome = { ...(structured as unknown as SimulationOutcome) };
  return { outcome, cliExitCode: structured.exitCode };
}

function stripArtifacts(report: Record<string, unknown>): Record<string, unknown> {
  const { artifacts: _ignored, ...rest } = report;
  return rest;
}

function normalizeSummary(summary: string, artifacts: NonNullable<SimulationOutcome["artifacts"]>): string {
  return [artifacts.reportPath, artifacts.tracePath, artifacts.summaryPath].reduce(
    (text, path) => text.split(path).join("<artifact>"),
    summary,
  );
}

function relativeArtifacts(fixture: DeliveryFixture, artifacts: NonNullable<SimulationOutcome["artifacts"]>): string[] {
  const root = `${fixture.cwd}/artifacts/runs`;
  return [artifacts.reportPath, artifacts.tracePath, artifacts.summaryPath].map((path) => {
    assert.ok(path.startsWith(root), `${path} must live under ${root}`);
    return relative(root, path).split("/").slice(3).join("/");
  });
}

async function compare(scenario: string): Promise<void> {
  const fixture = makeDeliveryFixture();
  try {
    const cli = await viaCli(fixture, scenario);
    const tool = await viaTool(fixture, scenario);

    assert.equal(tool.outcome.outcomeCategory, cli.outcome.outcomeCategory, "same outcome category");
    assert.equal(tool.cliExitCode, cli.cliExitCode, "same exit code");
    assert.equal(tool.outcome.verdict, cli.outcome.verdict, "same verdict");
    assert.equal(tool.outcome.expectationMatched, cli.outcome.expectationMatched, "same expectation comparison");
    assert.deepEqual(tool.outcome.failedChecks, cli.outcome.failedChecks, "same failed check set");

    assert.ok(cli.outcome.artifacts !== null && tool.outcome.artifacts !== null);
    const cliArtifacts = cli.outcome.artifacts;
    const toolArtifacts = tool.outcome.artifacts;
    for (const path of [cliArtifacts.reportPath, cliArtifacts.tracePath, cliArtifacts.summaryPath, toolArtifacts.reportPath, toolArtifacts.tracePath, toolArtifacts.summaryPath]) {
      assert.equal(statSync(path).isFile(), true, `${path} must exist`);
    }

    // Same structure: <scenario-id>/<target-digest>/<run-id>/<file>, with only the
    // run id differing between the two runs.
    assert.deepEqual(relativeArtifacts(fixture, toolArtifacts), relativeArtifacts(fixture, cliArtifacts));

    const cliReport = JSON.parse(readFileSync(cliArtifacts.reportPath, "utf8")) as Record<string, unknown>;
    const toolReport = JSON.parse(readFileSync(toolArtifacts.reportPath, "utf8")) as Record<string, unknown>;
    assert.deepEqual(stripArtifacts(toolReport), stripArtifacts(cliReport), "the reports differ only in their own artifact paths");
    assert.equal(readFileSync(toolArtifacts.tracePath, "utf8"), readFileSync(cliArtifacts.tracePath, "utf8"), "the traces are byte-identical");
    assert.equal(
      normalizeSummary(readFileSync(toolArtifacts.summaryPath, "utf8"), toolArtifacts),
      normalizeSummary(readFileSync(cliArtifacts.summaryPath, "utf8"), cliArtifacts),
      "the summaries differ only in the paths they name",
    );
  } finally {
    fixture.dispose();
  }
}

test("the CLI and the Codemode tool agree on a matching run", async () => {
  await compare(DEMO_PASS_SCENARIO);
});

test("the CLI and the Codemode tool agree on a violating run", async () => {
  await compare(DEMO_VIOLATION_SCENARIO);
});

test("the tool result carries the judgement, not the trajectory", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const result = await toolFor(fixture).execute(
      "tool-call-2",
      { scenario: DEMO_PASS_SCENARIO, context: { cwd: fixture.cwd } },
      undefined,
      undefined,
      undefined,
    );
    const structured = result.structuredContent as Record<string, unknown>;
    assert.deepEqual(
      Object.keys(structured).sort(),
      ["artifacts", "calls", "checks", "exitCode", "expectationMatched", "failedChecks", "faultCodes", "message", "outcomeCategory", "scenarioPath", "targetPath", "verdict"].sort(),
      "the structured payload is the outcome summary; a new field is a contract change",
    );
    assert.equal(typeof structured["calls"], "number", "a count, never the call list");
    assert.equal(structured["trace"], undefined);
    assert.equal(structured["events"], undefined);
    assert.equal(result.isError, false, "a VIOLATION or PASS is a successful simulation");
  } finally {
    fixture.dispose();
  }
});
