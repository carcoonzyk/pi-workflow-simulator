import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { basename, extname, relative } from "node:path";
import { runCli } from "../../src/cli/index.ts";
import { STRUCTURED_OUTCOME_FIELDS, createSimulateWorkflowTool } from "../../src/extension/index.ts";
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

/** One artifact path split into the four segments design #7 section 3 prescribes. */
interface ArtifactStructure {
  readonly scenarioId: string;
  readonly targetDigest: string;
  readonly runId: string;
  readonly files: readonly string[];
}

/**
 * The artifact layout as data: `<scenario-id>/<target-digest>/<run-id>/<file>`.
 *
 * Comparing the segments is the point. Comparing only the file names - the shape
 * this test used to have - accepts two surfaces that disagree on the scenario id or
 * the target digest, as long as they disagree *identically*; the run directories
 * would then be the only thing the assertion still measured.
 */
function structureOf(fixture: DeliveryFixture, artifacts: NonNullable<SimulationOutcome["artifacts"]>): ArtifactStructure {
  const root = `${fixture.cwd}/artifacts/runs`;
  const rows = [artifacts.reportPath, artifacts.tracePath, artifacts.summaryPath].map((path) => {
    assert.ok(path.startsWith(`${root}/`), `${path} must live under ${root}`);
    const parts = relative(root, path).split("/");
    assert.equal(parts.length, 4, `${path} must be <scenario-id>/<target-digest>/<run-id>/<file>`);
    const [scenarioId = "", targetDigest = "", runId = "", file = ""] = parts;
    return { scenarioId, targetDigest, runId, file };
  });
  const [first, ...rest] = rows;
  assert.ok(first !== undefined);
  for (const row of rest) {
    assert.deepEqual(
      [row.scenarioId, row.targetDigest, row.runId],
      [first.scenarioId, first.targetDigest, first.runId],
      "the three files of one run share one directory",
    );
  }
  return {
    scenarioId: first.scenarioId,
    targetDigest: first.targetDigest,
    runId: first.runId,
    files: rows.map((row) => row.file).sort(),
  };
}

/** The scenario id design #7 section 3 asks for: the scenario file's stem, derived here independently. */
function expectedScenarioId(scenarioPath: string): string {
  return basename(scenarioPath, extname(scenarioPath));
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

    const cliReport = JSON.parse(readFileSync(cliArtifacts.reportPath, "utf8")) as Record<string, unknown>;
    const toolReport = JSON.parse(readFileSync(toolArtifacts.reportPath, "utf8")) as Record<string, unknown>;

    // Same structure: <scenario-id>/<target-digest>/<run-id>/<file>. Each directory
    // is checked against its own source of truth, so two identically wrong layouts
    // cannot pass, and only <run-id> is allowed to differ between the two runs.
    const cliStructure = structureOf(fixture, cliArtifacts);
    const toolStructure = structureOf(fixture, toolArtifacts);
    assert.equal(cliStructure.scenarioId, expectedScenarioId(scenario), "the scenario id directory is the scenario file's stem");
    assert.equal(
      cliStructure.targetDigest,
      (cliReport["target"] as { readonly sha256?: unknown }).sha256,
      "the digest directory names the exact bytes that were simulated",
    );
    assert.match(cliStructure.targetDigest, /^[0-9a-f]{64}$/u, "a target digest is a lowercase sha256");
    assert.equal(toolStructure.scenarioId, cliStructure.scenarioId, "the tool lands under the same scenario id");
    assert.equal(toolStructure.targetDigest, cliStructure.targetDigest, "the tool lands under the same target digest");
    assert.deepEqual(toolStructure.files, cliStructure.files, "the run directory holds the same three files");
    assert.notEqual(toolStructure.runId, cliStructure.runId, "two runs, two run id directories");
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
    const schema = toolFor(fixture).outputSchema as { readonly required?: readonly string[] };
    assert.deepEqual(
      Object.keys(structured).sort(),
      [...STRUCTURED_OUTCOME_FIELDS].sort(),
      "the structured payload is the outcome summary; a new field is a contract change",
    );
    assert.deepEqual(
      Object.keys(structured).sort(),
      [...(schema.required ?? [])].sort(),
      "and it carries exactly the fields its own outputSchema requires",
    );
    assert.equal(typeof structured["calls"], "number", "a count, never the call list");
    assert.equal(structured["trace"], undefined);
    assert.equal(structured["events"], undefined);
    assert.equal(result.isError, false, "a VIOLATION or PASS is a successful simulation");
  } finally {
    fixture.dispose();
  }
});
