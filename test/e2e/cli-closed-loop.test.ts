import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { validateReportV1, type ReportV1 } from "../../src/contracts/report.ts";
import { createSimulateWorkflowTool } from "../../src/extension/index.ts";
import { INVALID_ENTRY_SCENARIO } from "./registry.ts";
import { legPath, makeE2eFixture, runBin } from "./harness.ts";

/**
 * The five exit-code rows, end to end through the real binary (#23 item 4; design #7
 * section 4).
 *
 * Each case measures the three surfaces the ticket asks to agree: the process exit
 * code, the report on disk, and the Codemode tool result for the same scenario. The
 * test never re-derives a verdict from prose - it compares the persisted
 * `report.verdict` with the structured outcome and with the tool's payload.
 */
interface CliOutcomeJson {
  readonly outcomeCategory: string;
  readonly exitCode: number;
  readonly verdict: string | null;
  readonly expectationMatched: boolean | null;
  readonly failedChecks: readonly string[];
  readonly faultCodes: readonly string[];
  readonly checks: { readonly passed: number; readonly failed: number; readonly error: number };
  readonly calls: number;
  readonly artifacts: { readonly reportPath: string; readonly tracePath: string; readonly summaryPath: string } | null;
  readonly message: string;
}

interface CliCase {
  readonly id: string;
  readonly file: string;
  readonly exitCode: 0 | 1 | 2 | 3 | 4;
  readonly category: string;
  readonly verdict: string | null;
  readonly boundary: string | null;
  readonly faults: readonly string[];
  readonly matched: boolean | null;
}

const CASES: readonly CliCase[] = [
  {
    id: "exit-0",
    file: "outcomes/ok-false.ts",
    exitCode: 0,
    category: "expectation-matched",
    verdict: "PASS",
    boundary: "completed",
    faults: [],
    matched: true,
  },
  {
    id: "exit-1",
    file: "outcomes/mismatch.ts",
    exitCode: 1,
    category: "expectation-unmatched",
    verdict: "PASS",
    boundary: "completed",
    faults: [],
    matched: false,
  },
  {
    id: "exit-2",
    file: INVALID_ENTRY_SCENARIO,
    exitCode: 2,
    category: "preflight-refused",
    verdict: null,
    boundary: null,
    faults: [],
    matched: null,
  },
  {
    id: "exit-3",
    file: "unsupported/host.ts",
    exitCode: 3,
    category: "unsupported",
    verdict: "UNSUPPORTED",
    boundary: "unsupported",
    faults: [],
    matched: true,
  },
  {
    id: "exit-4",
    file: "errors/unknown-call.ts",
    exitCode: 4,
    category: "simulation-error",
    verdict: "SIMULATION_ERROR",
    boundary: "simulation-error",
    faults: ["unknown-call"],
    matched: true,
  },
];

test("exit codes 0/1/2/3/4 agree with the report and with the Codemode tool", async (t) => {
  for (const entry of CASES) {
    const fixture = makeE2eFixture();
    try {
      const cli = await runBin(fixture, entry.file, ["--json"]);
      t.diagnostic(`${entry.id}: ${cli.command} -> exit ${cli.exitCode} (${cli.durationMs}ms)`);
      assert.ok(cli.command.includes("/bin/pi-workflow-simulator.mjs"), "the real bin was the process entry point");
      assert.equal(cli.exitCode, entry.exitCode, `${entry.id}: process exit code`);

      const outcome = JSON.parse(cli.stdout) as CliOutcomeJson;
      assert.equal(outcome.exitCode, entry.exitCode, `${entry.id}: the structured code matches the process code`);
      assert.equal(outcome.outcomeCategory, entry.category);
      assert.equal(outcome.verdict, entry.verdict);
      assert.equal(outcome.expectationMatched, entry.matched);
      assert.deepEqual(outcome.faultCodes, entry.faults);

      if (entry.exitCode === 2) {
        assert.equal(outcome.artifacts, null, "a refused preflight writes no report");
        assert.equal(outcome.verdict, null, "nothing ran, so there is no verdict");
        assert.match(outcome.message, /^scenario: /u, "the refusal names its cause and the offending module");
        assert.match(outcome.message, /takes exactly one of return\/throw, got neither/u);
        assert.equal(cli.stderr, "", "--json keeps the machine channel on stdout");
      } else {
        assert.equal(cli.stderr, "", `${entry.id}: a run with artifacts reports on stdout`);
        const artifacts = outcome.artifacts;
        assert.ok(artifacts !== null, `${entry.id}: the outcome names its artifacts`);
        for (const path of [artifacts.reportPath, artifacts.tracePath, artifacts.summaryPath]) {
          assert.equal(statSync(path).isFile(), true, `${entry.id}: ${path} must exist`);
        }
        const report = JSON.parse(readFileSync(artifacts.reportPath, "utf8")) as ReportV1;
        assert.deepEqual(validateReportV1(report).problems, [], `${entry.id}: the report satisfies ReportV1`);
        assert.equal(report.verdict, entry.verdict, `${entry.id}: the report and the CLI agree on the verdict`);
        assert.equal(report.execution.outcome, entry.boundary);
        assert.equal(report.expectation.matched, entry.matched);
        assert.deepEqual(report.artifacts, artifacts, `${entry.id}: the report names its own real paths`);
        assert.equal(report.preflight.status, "ok", `${entry.id}: a run that reports has an ok preflight`);
        assert.equal(report.preflight.cwd, fixture.cwd, `${entry.id}: the explicit cwd decided discovery`);
        t.diagnostic(`${entry.id}: report ${artifacts.reportPath}`);
      }

      // The Codemode tool is the same pipeline: same category, same code, same verdict.
      const tool = createSimulateWorkflowTool({ env: fixture.env, homeDir: fixture.homeDir });
      const toolResult = await tool.execute(
        "e2e-call",
        { scenario: legPath(entry.file), context: { cwd: fixture.cwd } },
        undefined,
        undefined,
        undefined,
      );
      const structured = toolResult.structuredContent as CliOutcomeJson | undefined;
      assert.ok(structured !== undefined, `${entry.id}: the tool returns the structured outcome`);
      assert.equal(structured.outcomeCategory, entry.category, `${entry.id}: tool category`);
      assert.equal(structured.exitCode, entry.exitCode, `${entry.id}: tool exit code`);
      assert.equal(structured.verdict, entry.verdict, `${entry.id}: tool verdict`);
      assert.equal(toolResult.isError, entry.exitCode === 2 || entry.exitCode === 4, `${entry.id}: only "no judgement" is a tool error`);
      if (entry.exitCode !== 2) {
        const toolArtifacts = structured.artifacts;
        assert.ok(toolArtifacts !== null, `${entry.id}: the tool names its artifacts too`);
        const toolReport = JSON.parse(readFileSync(toolArtifacts.reportPath, "utf8")) as ReportV1;
        assert.equal(toolReport.verdict, entry.verdict, `${entry.id}: the tool's report agrees`);
        t.diagnostic(`${entry.id}: tool report ${toolArtifacts.reportPath}`);
      }
    } finally {
      fixture.dispose();
    }
  }
});
