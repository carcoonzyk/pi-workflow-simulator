import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../src/cli/index.ts";
import { validateReportV1 } from "../../src/contracts/report.ts";
import {
  FIXTURES_DIR,
  DEMO_FAULT_SCENARIO,
  DEMO_PASS_SCENARIO,
  DEMO_PRECISE_REPRO_SCENARIO,
  DEMO_UNSUPPORTED_SCENARIO,
  DEMO_VIOLATION_SCENARIO,
  TASK_SENTINEL,
  makeDeliveryFixture,
  type DeliveryFixture,
} from "./fixtures/index.ts";

/**
 * The CLI end to end (pi-workflow-simulator#20 items 2 and 4).
 *
 * Each case pins one row of design #7 section 4 and the artifact promise beside it:
 * the returned paths are stat'ed, so "the report was written" is a fact and not a
 * sentence in the output.
 */
interface Captured {
  readonly out: string;
  readonly err: string;
}

async function run(
  fixture: DeliveryFixture,
  argv: readonly string[],
): Promise<{ readonly result: Awaited<ReturnType<typeof runCli>>; readonly captured: Captured }> {
  const out: string[] = [];
  const err: string[] = [];
  const result = await runCli({
    argv,
    env: fixture.env,
    homeDir: fixture.homeDir,
    io: { write: (text) => out.push(text), writeError: (text) => err.push(text) },
  });
  return { result, captured: { out: out.join(""), err: err.join("") } };
}

function argvFor(scenario: string, fixture: DeliveryFixture, extra: readonly string[] = []): string[] {
  return ["run", scenario, "--cwd", fixture.cwd, ...extra];
}

test("a matching run exits 0 and lands three stat-verified artifacts", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const { result, captured } = await run(fixture, argvFor(DEMO_PASS_SCENARIO, fixture));
    assert.equal(result.exitCode, 0);
    const outcome = result.outcome;
    assert.ok(outcome);
    assert.equal(outcome.outcomeCategory, "expectation-matched");
    assert.equal(outcome.verdict, "PASS");
    assert.equal(outcome.expectationMatched, true);
    assert.ok(outcome.artifacts !== null);

    const { reportPath, tracePath, summaryPath } = outcome.artifacts;
    for (const path of [reportPath, tracePath, summaryPath]) {
      assert.equal(statSync(path).isFile(), true, `${path} must exist after the CLI returns`);
      assert.ok(path.startsWith(`${fixture.cwd}/artifacts/runs/`), "the default root is <cwd>/artifacts/runs");
    }
    // <scenario-id>/<target-digest>/<run-id>/<file>
    assert.match(reportPath, /\/demo-scenario\/[0-9a-f]{64}\/[0-9A-Za-z._-]+\/report\.json$/u);

    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assert.deepEqual(validateReportV1(report).problems, []);
    assert.equal(report.verdict, "PASS");

    const summary = readFileSync(summaryPath, "utf8");
    assert.equal(summary.includes(TASK_SENTINEL), false, "the summary must not copy the task text");
    assert.equal(readFileSync(reportPath, "utf8").includes(TASK_SENTINEL), true, "the report keeps the task as evidence");

    const seqs = readFileSync(tracePath, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line).seq as number);
    assert.ok(seqs.length >= 2, `expected the launch events, saw ${seqs.length}`);
    assert.deepEqual(seqs, [...seqs].sort((left, right) => left - right), "trace seq is monotonic");
    assert.equal(new Set(seqs).size, seqs.length, "trace seq never repeats");

    assert.match(captured.out, /outcome: expectation-matched \(exit 0\)/u);
    assert.equal(captured.err, "", "a successful run says nothing on stderr");
  } finally {
    fixture.dispose();
  }
});

/** A scenario module whose own `context.cwd` names the run directory. */
function writeContextScenario(fixture: DeliveryFixture): string {
  const source = `export default {
  context: { cwd: ${JSON.stringify(fixture.cwd)} },
  target: { path: ${JSON.stringify(join(FIXTURES_DIR, "demo-target.js"))}, sha256: "b3298449fb3ac5befc63b8341cc7d4018a0ce17aaabdf8a10272ac3a4a387bec" },
  args: { ticket: 104 },
  results: [
    { when: { key: "104-w1", occurrence: 1 }, return: { ok: true, output: "WORKER_DELIVERY" } },
    { when: { key: "104-r1", occurrence: 1 }, return: { ok: true, output: "VERDICT: PASS" } },
  ],
  checks: {
    delivered: (context) => {
      if (context.result.value?.worker !== "WORKER_DELIVERY") throw new Error("worker delivery missing");
    },
  },
  expect: { verdict: "PASS", failedChecks: [] },
};`;
  const path = join(fixture.root, "context-scenario.ts");
  writeFileSync(path, source);
  return path;
}

test("a scenario-declared context.cwd is the explicit cwd, never the shell directory", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const scenarioPath = writeContextScenario(fixture);
    const { result, captured } = await run(fixture, ["run", scenarioPath]);
    assert.equal(captured.err, "", "no refusal: the scenario declared its own cwd");
    assert.equal(result.exitCode, 0);
    assert.equal(result.outcome?.verdict, "PASS");
    assert.ok(result.outcome?.artifacts !== null);
    assert.ok(
      result.outcome.artifacts.reportPath.startsWith(`${fixture.cwd}/artifacts/runs/`),
      "the context cwd, not the shell directory, decided where the evidence landed",
    );
  } finally {
    fixture.dispose();
  }
});

test("a completed run that does not match its expectation exits 1", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const { result, captured } = await run(fixture, argvFor(DEMO_VIOLATION_SCENARIO, fixture));
    assert.equal(result.exitCode, 1);
    assert.equal(result.outcome?.outcomeCategory, "expectation-unmatched");
    assert.equal(result.outcome?.verdict, "VIOLATION");
    assert.deepEqual(result.outcome?.failedChecks, ["retry-carries-current-worker-output"]);
    assert.match(captured.out, /failed checks: retry-carries-current-worker-output/u);
    assert.ok(result.outcome?.artifacts !== null, "a VIOLATION still produces its evidence");
  } finally {
    fixture.dispose();
  }
});

test("a precise reproduction of a known defect exits 0 with a matched expectation", async () => {
  const fixture = makeDeliveryFixture();
  try {
    // #20 item 2 / #7 section 2: the defect version reproduced exactly is a *pass*
    // for the scenario that predicts it. This row is the one the four demo
    // fixtures never exercised, so a mapping that demoted VIOLATION to a failure
    // stayed invisible.
    const { result, captured } = await run(fixture, argvFor(DEMO_PRECISE_REPRO_SCENARIO, fixture));
    assert.equal(result.exitCode, 0);
    const outcome = result.outcome;
    assert.ok(outcome);
    assert.equal(outcome.outcomeCategory, "expectation-matched");
    assert.equal(outcome.verdict, "VIOLATION", "the verdict is still VIOLATION: the expectation matched, the defect is real");
    assert.equal(outcome.expectationMatched, true);
    assert.deepEqual(outcome.failedChecks, ["retry-carries-current-worker-output"]);
    assert.ok(outcome.artifacts !== null, "a reproduced defect is evidence, so its report must exist");
    assert.match(captured.out, /outcome: expectation-matched \(exit 0\)/u);
    assert.equal(captured.err, "");

    // The report records what the scenario predicted, so the exit code is auditable.
    const report = JSON.parse(readFileSync(outcome.artifacts.reportPath, "utf8"));
    assert.equal(report.verdict, "VIOLATION");
    assert.deepEqual(report.expectation, {
      matched: true,
      expectedVerdict: "VIOLATION",
      failedChecks: ["retry-carries-current-worker-output"],
    });
  } finally {
    fixture.dispose();
  }
});

test("a missing or relative cwd refuses before the simulation starts (exit 2)", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const missing = await run(fixture, ["run", DEMO_PASS_SCENARIO]);
    assert.equal(missing.result.exitCode, 2);
    assert.equal(missing.result.outcome?.outcomeCategory, "preflight-refused");
    assert.equal(missing.result.outcome?.verdict, null);
    assert.equal(missing.result.outcome?.artifacts, null, "a refused preflight writes no report");
    assert.match(missing.result.outcome?.message ?? "", /cwd:/u);
    assert.equal(missing.captured.out, "", "nothing is printed to stdout when nothing ran");
    assert.match(missing.captured.err, /preflight refused \(exit 2\)/u);

    const relative = await run(fixture, ["run", DEMO_PASS_SCENARIO, "--cwd", "project"]);
    assert.equal(relative.result.exitCode, 2);
    assert.match(relative.result.outcome?.message ?? "", /cwd must be an absolute path/u);
  } finally {
    fixture.dispose();
  }
});

test("an unmodelled capability exits 3 even when the expectation matched", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const { result } = await run(fixture, argvFor(DEMO_UNSUPPORTED_SCENARIO, fixture));
    assert.equal(result.exitCode, 3);
    assert.equal(result.outcome?.outcomeCategory, "unsupported");
    assert.equal(result.outcome?.verdict, "UNSUPPORTED");
    assert.equal(result.outcome?.expectationMatched, true, "the expectation matched, the code still says UNSUPPORTED");
    assert.ok(result.outcome?.artifacts !== null);
  } finally {
    fixture.dispose();
  }
});

test("a runner fault exits 4 and names the fault", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const { result } = await run(fixture, argvFor(DEMO_FAULT_SCENARIO, fixture));
    assert.equal(result.exitCode, 4);
    assert.equal(result.outcome?.outcomeCategory, "simulation-error");
    assert.equal(result.outcome?.verdict, "SIMULATION_ERROR");
    assert.deepEqual(result.outcome?.faultCodes, ["unknown-call"]);
  } finally {
    fixture.dispose();
  }
});

test("a report that cannot be written exits 4 and never claims PASS", async () => {
  const fixture = makeDeliveryFixture();
  try {
    fixture.blockArtifactsInside(fixture.cwd);
    const { result, captured } = await run(fixture, argvFor(DEMO_PASS_SCENARIO, fixture));
    assert.equal(result.exitCode, 4);
    assert.equal(result.outcome?.outcomeCategory, "report-failed");
    assert.equal(result.outcome?.artifacts, null, "no path is returned unless it was stat-verified");
    // The run really did decide PASS; the *outcome* is still a failure because the
    // evidence could not be landed, and the exit code must not be 0.
    assert.equal(result.outcome?.verdict, "PASS");
    assert.equal(result.outcome?.expectationMatched, true);
    assert.match(captured.err, /report failure \(exit 4\)/u);
    assert.equal(captured.out, "");
  } finally {
    fixture.dispose();
  }
});

test("--json prints the structured outcome instead of prose", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const { result, captured } = await run(fixture, argvFor(DEMO_PASS_SCENARIO, fixture, ["--json"]));
    assert.equal(result.exitCode, 0);
    const parsed = JSON.parse(captured.out) as { readonly outcomeCategory?: unknown; readonly exitCode?: unknown };
    assert.equal(parsed.outcomeCategory, "expectation-matched");
    assert.equal(parsed.exitCode, 0);
  } finally {
    fixture.dispose();
  }
});

test("a usage error is exit 2 with a structured usage-error outcome", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const { result, captured } = await run(fixture, ["simulate", DEMO_PASS_SCENARIO]);
    assert.equal(result.exitCode, 2);
    // #20 item 2 / P2-1: `usage-error` is in the category list, so it must be a
    // value a caller can receive - not an enum member nothing ever produces.
    const outcome = result.outcome;
    assert.ok(outcome, "a usage error is an outcome, not a null");
    assert.equal(outcome.outcomeCategory, "usage-error");
    assert.equal(outcome.exitCode, 2);
    assert.equal(outcome.verdict, null, "nothing ran");
    assert.equal(outcome.expectationMatched, null);
    assert.equal(outcome.artifacts, null);
    assert.equal(outcome.scenarioPath, null);
    assert.match(outcome.message, /unknown command/u);
    assert.equal(captured.out, "", "the human channel is stderr; stdout stays empty without --json");
    assert.match(captured.err, /unknown command/u);
    assert.match(captured.err, /usage: pi-workflow-simulator run/u);
  } finally {
    fixture.dispose();
  }
});

test("a usage error with --json still answers in the machine channel", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const { result, captured } = await run(fixture, ["run", "--json"]);
    assert.equal(result.exitCode, 2);
    const parsed = JSON.parse(captured.out) as { readonly outcomeCategory?: unknown; readonly exitCode?: unknown; readonly artifacts?: unknown };
    assert.equal(parsed.outcomeCategory, "usage-error", "the caller asked for machine output and got the category");
    assert.equal(parsed.exitCode, 2);
    assert.equal(parsed.artifacts, null);
    assert.equal(result.outcome?.outcomeCategory, "usage-error");
    assert.match(captured.err, /missing scenario path/u, "the human reason is still on stderr");
  } finally {
    fixture.dispose();
  }
});
