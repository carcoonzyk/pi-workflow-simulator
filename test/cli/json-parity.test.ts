import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { runCli } from "../../src/cli/index.ts";
import { createSimulateWorkflowTool } from "../../src/extension/index.ts";
import type { SimulationOutcome } from "../../src/report/index.ts";
import { DRAFT_SINGLE, PINNED_NOW, PINNED_RUN_ID, catalogEvidence, makeV2Fixture, type V2Fixture } from "../report/v2-fixtures.ts";

/**
 * CLI and Codemode parity on the **JSON v2** surface (delivery contract #45 section
 * 8 item 5; ticket #53 acceptance "CLI/Codemode 同 verdict 同身份").
 *
 * `test/cli/consistency.test.ts` measures the same claim for the legacy module path,
 * where `scenarioIdentity` is always null and the report is always ReportV1. That
 * test therefore cannot see a drift in the identity, the located issues or the
 * predicate field - this file is the JSON counterpart, and it compares the two
 * *products* (structured outcome + report bytes + trace bytes + summary), not the
 * shared function name.
 */
const SILENT = { write: () => undefined, writeError: () => undefined };

interface Pair {
  readonly cli: SimulationOutcome;
  readonly cliExit: number;
  readonly tool: Record<string, unknown>;
  readonly toolExit: number;
  readonly toolIsError: boolean;
}

function fixtureWithDraft(): V2Fixture {
  const fixture = makeV2Fixture();
  fixture.base.write(DRAFT_SINGLE, fixture.base.single());
  return fixture;
}

async function runBoth(fixture: V2Fixture, params: { readonly relativePath?: string; readonly catalogId?: string }): Promise<Pair> {
  const argv =
    params.catalogId === undefined
      ? ["run", fixture.base.pathOf(params.relativePath ?? DRAFT_SINGLE), "--cwd", fixture.base.cwd, "--json"]
      : ["run", "--catalog-id", params.catalogId, "--cwd", fixture.base.cwd, "--json"];
  const cli = await runCli({
    argv,
    env: {},
    homeDir: fixture.base.homeDir,
    runId: PINNED_RUN_ID,
    now: PINNED_NOW,
    packageRoot: fixture.packageRoot,
    io: SILENT,
  });
  assert.ok(cli.outcome !== null, "the CLI produced a structured outcome");
  const tool = createSimulateWorkflowTool({ env: {}, homeDir: fixture.base.homeDir, packageRoot: fixture.packageRoot });
  const toolResult = await tool.execute(
    "parity-1",
    {
      ...(params.catalogId === undefined ? { scenario: fixture.base.pathOf(params.relativePath ?? DRAFT_SINGLE) } : { catalogId: params.catalogId }),
      context: { cwd: fixture.base.cwd },
    },
    undefined,
    undefined,
    undefined,
  );
  const structured = toolResult.structuredContent as Record<string, unknown>;
  return {
    cli: cli.outcome,
    cliExit: cli.exitCode,
    tool: structured,
    toolExit: structured["exitCode"] as number,
    toolIsError: toolResult.isError === true,
  };
}

/** The two products must agree on every judgement field, and on the whole identity. */
function assertSameJudgement(pair: Pair): void {
  assert.equal(pair.toolExit, pair.cliExit, "same exit code");
  assert.equal(pair.tool["outcomeCategory"], pair.cli.outcomeCategory, "same outcome category");
  assert.equal(pair.tool["verdict"], pair.cli.verdict, "same verdict");
  assert.equal(pair.tool["expectationMatched"], pair.cli.expectationMatched, "same expectation comparison");
  assert.deepEqual(pair.tool["failedChecks"], [...pair.cli.failedChecks], "same failed-check set");
  assert.deepEqual(pair.tool["faultCodes"], [...pair.cli.faultCodes], "same runner faults");
  assert.deepEqual(pair.tool["checks"], { ...pair.cli.checks }, "same check tally");
  assert.equal(pair.tool["calls"], pair.cli.calls, "same launch count");
  assert.deepEqual(
    pair.tool["scenarioIdentity"],
    pair.cli.scenarioIdentity,
    "same scenario identity: path + contractVersion + sha256 + sourceKind + reference",
  );
  assert.deepEqual(pair.tool["issues"], pair.cli.issues, "same located issues");
  assert.equal(pair.toolIsError, pair.cliExit === 2 || pair.cliExit === 4, "isError follows the exit code, not the verdict");
}

/** One report, minus its own artifact paths (the two runs are different directories). */
function reportWithoutPaths(outcome: SimulationOutcome): Record<string, unknown> {
  assert.ok(outcome.artifacts !== null, outcome.message);
  const report = JSON.parse(readFileSync(outcome.artifacts.reportPath, "utf8")) as Record<string, unknown>;
  const { artifacts: _artifacts, ...rest } = report;
  return rest;
}

/** One run directory becomes a placeholder, so two run ids do not look like a drift. */
function normalizeSummary(text: string, runDir: string): string {
  return text.split(runDir).join("<artifact-dir>");
}

test("a draft scenario: CLI and Codemode agree on judgement, identity and evidence", async () => {
  const fixture = fixtureWithDraft();
  try {
    const pair = await runBoth(fixture, { relativePath: DRAFT_SINGLE });
    assertSameJudgement(pair);
    assert.equal(pair.cli.verdict, "PASS");
    assert.ok(pair.cli.scenarioIdentity !== null, "the JSON path always carries an identity");
    assert.equal(pair.cli.scenarioIdentity.sourceKind, "draft");
    assert.equal(pair.cli.scenarioIdentity.contractVersion, 2);

    // The reports differ only in the artifact paths each run wrote.
    const cliReport = reportWithoutPaths(pair.cli);
    assert.ok(pair.cli.artifacts !== null);
    const toolStructured = pair.tool as { readonly artifacts?: { readonly reportPath?: string } };
    assert.ok(toolStructured.artifacts?.reportPath !== undefined);
    const toolReport = JSON.parse(readFileSync(toolStructured.artifacts.reportPath, "utf8")) as Record<string, unknown>;
    const { artifacts: _toolArtifacts, ...toolRest } = toolReport;
    assert.deepEqual(toolRest, cliReport, "one report body, two adapters");

    const trace = (outcome: SimulationOutcome): string => {
      assert.ok(outcome.artifacts !== null);
      return readFileSync(outcome.artifacts.tracePath, "utf8");
    };
    const toolDir = dirname(toolStructured.artifacts.reportPath);
    assert.equal(readFileSync(join(toolDir, "trace.jsonl"), "utf8"), trace(pair.cli), "the traces are byte-identical");

    // The summaries differ only in the paths they name, exactly like the V1 pair.
    assert.ok(pair.cli.artifacts !== null);
    const cliSummary = normalizeSummary(readFileSync(pair.cli.artifacts.summaryPath, "utf8"), dirname(pair.cli.artifacts.reportPath));
    const toolSummary = normalizeSummary(readFileSync(join(toolDir, "summary.md"), "utf8"), toolDir);
    assert.equal(toolSummary, cliSummary, "one summary body, two adapters");
  } finally {
    fixture.dispose();
  }
});

test("a catalogId: CLI and Codemode resolve the same published bytes and identity", async () => {
  const fixture = makeV2Fixture();
  try {
    const written = fixture.base.write("scenarios/catalog/workflow-closeout/one.scenario.json", { ...fixture.base.single(), ...catalogEvidence() });
    const { createHash } = await import("node:crypto");
    const sha = createHash("sha256").update(readFileSync(written)).digest("hex");
    fixture.writeIndex([{ reference: "workflow-closeout/single-case", path: relative(fixture.packageRoot, written), sha256: sha, case: "single-case" }]);
    const pair = await runBoth(fixture, { catalogId: "workflow-closeout/single-case" });
    assertSameJudgement(pair);
    assert.equal(pair.cliExit, 0, JSON.stringify(pair.tool));
    assert.equal(pair.cli.scenarioIdentity?.sourceKind, "catalog");
    assert.equal(pair.cli.scenarioIdentity?.sha256, sha);
    assert.deepEqual(reportWithoutPaths(pair.cli)["scenario"], pair.tool["scenarioIdentity"]);
  } finally {
    fixture.dispose();
  }
});

test("a refused scenario: both surfaces report the same located issues", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.writeRaw(DRAFT_SINGLE, "{ not json");
    const pair = await runBoth(fixture, { relativePath: DRAFT_SINGLE });
    assertSameJudgement(pair);
    assert.equal(pair.cliExit, 2);
    assert.ok(pair.cli.issues.length >= 1);
    assert.ok(pair.cli.issues.every((issue) => issue.code === "malformed-json"));
    assert.equal(pair.toolIsError, true);
  } finally {
    fixture.dispose();
  }
});

test("a run with several failed checks: the whole failed set crosses both surfaces", async () => {
  const fixture = makeV2Fixture();
  try {
    // Two independent failures, so a surface that truncates or reorders the failed
    // set cannot hide behind a single-element array.
    fixture.base.write(
      DRAFT_SINGLE,
      fixture.base.single({
        checks: [
          { name: "verdict-field-present", predicate: "result.field@1", with: { path: "/verdict", op: "exists" } },
          { name: "second-launch-happened", predicate: "launch.count@1", with: { key: "b", expected: 1 } },
          { name: "task-mentions-never", predicate: "launch.text@1", with: { selector: { key: "a" }, source: "task", contains: ["NEVER-PRESENT"] } },
        ],
        expect: { verdict: "VIOLATION", failedChecks: ["second-launch-happened", "task-mentions-never"] },
      }),
    );
    const pair = await runBoth(fixture, { relativePath: DRAFT_SINGLE });
    assertSameJudgement(pair);
    assert.equal(pair.cli.verdict, "VIOLATION");
    assert.deepEqual(pair.cli.failedChecks.length, 2, "the fixture must produce two failed checks");
    assert.deepEqual(pair.tool["failedChecks"], [...pair.cli.failedChecks]);
  } finally {
    fixture.dispose();
  }
});
