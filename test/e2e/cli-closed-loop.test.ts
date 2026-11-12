import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSimulateWorkflowTool } from "../../src/extension/index.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { makeExitLegs, type ExitLeg, type ExitLegFixture } from "../cli/json-legs.ts";

/**
 * The five exit-code rows, end to end through the real binary (pi-workflow-simulator#23
 * item 4; design #7 section 4; re-based on JSON by pi-workflow-simulator#68).
 *
 * Each case measures the three surfaces the ticket asks to agree: the process exit
 * code, the report on disk, and the Codemode tool result for the same scenario. The
 * test never re-derives a verdict from prose - it compares the persisted
 * `report.verdict` with the structured outcome and with the tool's payload.
 *
 * The input is the same `test/cli/json-legs.ts` fixture the in-process CLI test uses,
 * so the two files cannot disagree about what "exit 3" means. The only row whose
 * assertions differ is exit 2, which is now the retired-suffix refusal: the ticket's
 * negative control, measured at the process boundary where a shell sees it.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BIN = join(ROOT, "bin", "pi-workflow-simulator.mjs");

interface CliOutcomeJson {
  readonly outcomeCategory: string;
  readonly exitCode: number;
  readonly verdict: string | null;
  readonly expectationMatched: boolean | null;
  readonly failedChecks: readonly string[];
  readonly faultCodes: readonly string[];
  readonly calls: number;
  readonly artifacts: { readonly reportPath: string; readonly tracePath: string; readonly summaryPath: string } | null;
  readonly message: string;
}

interface Invocation {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly command: string;
}

async function runBin(legs: ExitLegFixture, leg: ExitLeg): Promise<Invocation> {
  const argv = [BIN, "run", leg.scenarioPath, "--cwd", legs.fixture.base.cwd, "--json"];
  const child = spawn(process.execPath, argv, {
    cwd: legs.fixture.root,
    env: { PATH: dirname(process.execPath), HOME: legs.fixture.base.homeDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stdout = child.stdout;
  const stderr = child.stderr;
  if (stdout === null || stderr === null) throw new Error("the CLI was spawned without pipes");
  let out = "";
  let err = "";
  stdout.setEncoding("utf8").on("data", (chunk: string) => {
    out += chunk;
  });
  stderr.setEncoding("utf8").on("data", (chunk: string) => {
    err += chunk;
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === null) reject(new Error("the CLI was killed by " + String(signal)));
      else resolve(code);
    });
  }).finally(() => {
    clearTimeout(timer);
  });
  return { exitCode, stdout: out, stderr: err, command: [process.execPath, ...argv].join(" ") };
}

test("exit codes 0/1/2/3/4 agree with the report and with the Codemode tool", async (t) => {
  const legs = makeExitLegs();
  try {
    for (const entry of legs.legs) {
      const cli = await runBin(legs, entry);
      t.diagnostic(entry.id + ": " + cli.command + " -> exit " + String(cli.exitCode));
      assert.ok(cli.command.includes("/bin/pi-workflow-simulator.mjs"), "the real bin was the process entry point");
      assert.equal(cli.exitCode, entry.exitCode, entry.id + ": process exit code (stderr: " + cli.stderr + ")");

      const outcome = JSON.parse(cli.stdout) as CliOutcomeJson;
      assert.equal(outcome.exitCode, entry.exitCode, entry.id + ": the structured code matches the process code");
      assert.equal(outcome.outcomeCategory, entry.category);
      assert.equal(outcome.verdict, entry.verdict);
      assert.equal(outcome.expectationMatched, entry.matched, entry.id + ": the reproduction comparison, observed " + JSON.stringify(outcome.failedChecks));
      assert.deepEqual(outcome.faultCodes, entry.faults);
      // A refusal still tells a human why on stderr (that is the point of a *named*
      // refusal); a successful row keeps stderr silent.
      if (entry.exitCode === 2) {
        assert.match(cli.stderr, /scenario\.unsupported-format/u, entry.id + ": the reason reaches a human too");
      } else {
        assert.equal(cli.stderr, "", entry.id + ": --json keeps the machine channel on stdout");
      }

      if (entry.exitCode === 2) {
        assert.equal(outcome.artifacts, null, "a refused input writes no report");
        assert.equal(outcome.verdict, null, "nothing ran, so there is no verdict");
        assert.equal(outcome.calls, 0, "nothing was launched");
        assert.match(outcome.message, /scenario\.unsupported-format/u, "the refusal is named, not a default branch");
        t.diagnostic(entry.id + ": " + outcome.message);
      } else {
        const artifacts = outcome.artifacts;
        assert.ok(artifacts !== null, entry.id + ": the outcome names its artifacts");
        for (const path of [artifacts.reportPath, artifacts.tracePath, artifacts.summaryPath]) {
          assert.equal(statSync(path).isFile(), true, entry.id + ": " + path + " must exist");
        }
        const report = JSON.parse(readFileSync(artifacts.reportPath, "utf8")) as Record<string, unknown>;
        assert.deepEqual(validateReportV2(report).problems, [], entry.id + ": the report satisfies ReportV2");
        assert.equal(report["reportSchemaVersion"], 2);
        assert.equal(report["verdict"], entry.verdict, entry.id + ": the report and the CLI agree on the verdict");
        assert.deepEqual(report["artifacts"], artifacts, entry.id + ": the report names its own real paths");
        assert.equal((report["preflight"] as Record<string, unknown>)["cwd"], legs.fixture.base.cwd, entry.id + ": the explicit cwd decided discovery");
        t.diagnostic(entry.id + ": report " + artifacts.reportPath);
      }

      // The Codemode tool is the same pipeline: same category, same code, same verdict.
      const tool = createSimulateWorkflowTool({ env: {}, homeDir: legs.fixture.base.homeDir, packageRoot: legs.fixture.packageRoot });
      const toolResult = await tool.execute(
        "e2e-call",
        { scenario: entry.scenarioPath, context: { cwd: legs.fixture.base.cwd } },
        undefined,
        undefined,
        undefined,
      );
      const structured = toolResult.structuredContent as CliOutcomeJson | undefined;
      assert.ok(structured !== undefined, entry.id + ": the tool returns the structured outcome");
      assert.equal(structured.outcomeCategory, entry.category, entry.id + ": tool category");
      assert.equal(structured.exitCode, entry.exitCode, entry.id + ": tool exit code");
      assert.equal(structured.verdict, entry.verdict, entry.id + ": tool verdict");
      assert.equal(toolResult.isError, entry.exitCode === 2 || entry.exitCode === 4, entry.id + ': only "no judgement" is a tool error');
      if (entry.exitCode !== 2) {
        const toolArtifacts = structured.artifacts;
        assert.ok(toolArtifacts !== null, entry.id + ": the tool names its artifacts too");
        const toolReport = JSON.parse(readFileSync(toolArtifacts.reportPath, "utf8")) as Record<string, unknown>;
        assert.equal(toolReport["verdict"], entry.verdict, entry.id + ": the tool's report agrees");
        t.diagnostic(entry.id + ": tool report " + toolArtifacts.reportPath);
      }
    }
  } finally {
    legs.dispose();
  }
});
