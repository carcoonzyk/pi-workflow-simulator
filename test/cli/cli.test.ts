import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "./cli-harness.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { DRAFT_SINGLE, PINNED_NOW, PINNED_RUN_ID } from "../report/v2-fixtures.ts";
import { makeExitLegs, type ExitLegFixture } from "./json-legs.ts";

/**
 * The CLI contract on the JSON pipeline (pi-workflow-simulator#20 item 2; delivery
 * contract #45 sections 4/8; hard cutover pi-workflow-simulator#68).
 *
 * Every row below used to run a committed TypeScript scenario module. The contract
 * it measures is unchanged - exit codes 0/1/2/3/4, the explicit-cwd rule, the three
 * stat-verified artifacts, the machine channel - but the input is now what the
 * product actually reads: a `.scenario.json` draft under a real package root, run
 * through the one pipeline. `test/cli/json-legs.ts` owns the five legs so this file
 * and the end-to-end process test measure the same inputs.
 *
 * The three failure shapes the ticket separates are still separated here, and each
 * one is a row: a wrong *call* (usage, exit 2), an input the product does not read
 * (`scenario.unsupported-format`, exit 2), and a run whose evidence could not be
 * written (exit 4 with the verdict preserved).
 */
interface Captured {
  out: string;
  err: string;
}

interface Run {
  readonly exitCode: number;
  readonly outcome: Record<string, unknown> | null;
  readonly captured: Captured;
}

function legOf(legs: ExitLegFixture, id: string) {
  const leg = legs.legs.find((entry) => entry.id === id);
  assert.ok(leg !== undefined, "no leg registered for " + id);
  return leg;
}

async function run(
  legs: ExitLegFixture,
  argv: readonly string[],
  options: { readonly runId?: string; readonly artifactsRoot?: string } = {},
): Promise<Run> {
  const captured: Captured = { out: "", err: "" };
  const result = await runCli({
    argv,
    env: {},
    homeDir: legs.fixture.base.homeDir,
    packageRoot: legs.fixture.packageRoot,
    runId: options.runId ?? PINNED_RUN_ID,
    now: PINNED_NOW,
    ...(options.artifactsRoot === undefined ? {} : { artifactsRoot: options.artifactsRoot }),
    io: {
      write: (text) => {
        captured.out += text;
      },
      writeError: (text) => {
        captured.err += text;
      },
    },
  });
  const outcome = result.outcome as unknown as Record<string, unknown> | null;
  return { exitCode: result.exitCode, outcome, captured };
}

/** The three artifacts really exist and are non-empty; the report is a ReportV2. */
function assertArtifacts(outcome: Record<string, unknown>, label: string): Record<string, unknown> {
  const artifacts = outcome["artifacts"] as { reportPath: string; tracePath: string; summaryPath: string } | null;
  assert.ok(artifacts !== null, label + ": the outcome names its artifacts");
  for (const path of [artifacts.reportPath, artifacts.tracePath, artifacts.summaryPath]) {
    assert.equal(statSync(path).isFile(), true, label + ": " + path + " must be a file");
  }
  // trace.jsonl is a stream: a run with no launches legitimately writes zero events,
  // so "exists and is a file" is the assertion there, not "non-empty".
  assert.equal(statSync(artifacts.tracePath).size >= 0, true, label + ": the trace file exists");
  for (const path of [artifacts.reportPath, artifacts.summaryPath]) {
    assert.ok(statSync(path).size > 0, label + ": " + path + " must not be empty");
  }
  const report = JSON.parse(readFileSync(artifacts.reportPath, "utf8")) as Record<string, unknown>;
  assert.deepEqual(validateReportV2(report).problems, [], label + ": the report satisfies ReportV2");
  assert.equal(report["reportSchemaVersion"], 2);
  assert.deepEqual(report["artifacts"], artifacts, label + ": the report names its own real paths");
  return report;
}

test("a matching run exits 0 and lands three stat-verified artifacts", async () => {
  const legs = makeExitLegs();
  try {
    const leg = legOf(legs, "exit-0");
    const result = await run(legs, ["run", leg.scenarioPath, "--cwd", legs.fixture.base.cwd]);
    assert.equal(result.exitCode, 0, result.captured.err);
    assert.equal(result.outcome?.["outcomeCategory"], "expectation-matched");
    assert.equal(result.outcome?.["verdict"], "PASS");
    const report = assertArtifacts(result.outcome ?? {}, "exit-0");
    assert.equal(report["verdict"], "PASS");
    assert.equal((report["preflight"] as Record<string, unknown>)["cwd"], legs.fixture.base.cwd, "the explicit cwd decided discovery");
    assert.match(result.captured.out, /^outcome: expectation-matched/u, "the human channel is stdout");
    assert.equal(result.captured.err, "");
  } finally {
    legs.dispose();
  }
});

test("a scenario-declared context.cwd is the explicit cwd, never the shell directory", async () => {
  const legs = makeExitLegs();
  try {
    // A draft that declares its own context.cwd is run without --cwd: the declared
    // value must be the one discovery used, and a *relative* one is refused by name.
    legs.fixture.base.write(DRAFT_SINGLE, legs.fixture.base.single({ context: { cwd: legs.fixture.base.cwd } }));
    const declared = await run(legs, ["run", legs.fixture.base.pathOf(DRAFT_SINGLE)]);
    assert.equal(declared.exitCode, 0, String(declared.outcome?.["message"]));
    const report = assertArtifacts(declared.outcome ?? {}, "context.cwd");
    assert.equal((report["preflight"] as Record<string, unknown>)["cwd"], legs.fixture.base.cwd, "the scenario's own cwd was used");

    legs.fixture.base.write(DRAFT_SINGLE, legs.fixture.base.single({ context: { cwd: "relative/project" } }));
    const relative = await run(legs, ["run", legs.fixture.base.pathOf(DRAFT_SINGLE)]);
    assert.equal(relative.exitCode, 2);
    assert.equal(relative.outcome?.["artifacts"], null, "a refused cwd writes no evidence");
    // The A1 schema owns the shape of a declared cwd, so the refusal is the schema's
    // located issue (a relative path violates the absolute-path pattern) rather than
    // the runtime's `cwd-not-absolute`; what matters is that it is located and named.
    const issues = relative.outcome?.["issues"] as readonly { code: string; pointer: string }[];
    assert.equal(issues.length, 1, JSON.stringify(issues));
    assert.equal(issues[0]?.pointer, "/context/cwd");
    assert.equal(issues[0]?.code, "invalid-value");
  } finally {
    legs.dispose();
  }
});

test("a completed run that does not match its expectation exits 1", async () => {
  const legs = makeExitLegs();
  try {
    const leg = legOf(legs, "exit-1");
    const result = await run(legs, ["run", leg.scenarioPath, "--cwd", legs.fixture.base.cwd]);
    assert.equal(result.exitCode, 1);
    assert.equal(result.outcome?.["outcomeCategory"], "expectation-unmatched");
    assert.equal(result.outcome?.["verdict"], "PASS", "the run's own verdict is unchanged; only the prediction missed");
    assert.equal(result.outcome?.["expectationMatched"], false);
    assertArtifacts(result.outcome ?? {}, "exit-1");
  } finally {
    legs.dispose();
  }
});

test("a precise reproduction of a known defect exits 0 with a matched expectation", async () => {
  const legs = makeExitLegs();
  try {
    // The defect: a check that reds, declared as the expectation. A reproduction is
    // an exit 0, because the run did exactly what the scenario predicted.
    legs.fixture.base.write(
      DRAFT_SINGLE,
      legs.fixture.base.single({
        checks: [{ name: "verdict-is-pass", predicate: "result.field@1", with: { path: "/verdict", op: "equals", expected: "FAIL" } }],
        expect: { verdict: "VIOLATION", failedChecks: ["verdict-is-pass"] },
      }),
    );
    const result = await run(legs, ["run", legs.fixture.base.pathOf(DRAFT_SINGLE), "--cwd", legs.fixture.base.cwd]);
    assert.equal(result.exitCode, 0, String(result.outcome?.["message"]));
    assert.equal(result.outcome?.["verdict"], "VIOLATION");
    assert.deepEqual(result.outcome?.["failedChecks"], ["verdict-is-pass"]);
    assert.equal(result.outcome?.["expectationMatched"], true);
    assertArtifacts(result.outcome ?? {}, "repro");
  } finally {
    legs.dispose();
  }
});

test("a missing or relative cwd refuses before the simulation starts (exit 2)", async () => {
  const legs = makeExitLegs();
  try {
    const fixture = legs.fixture;
    const cases: readonly (readonly [string, readonly string[]])[] = [
      ["missing", ["run", fixture.base.pathOf(DRAFT_SINGLE)]],
      ["relative", ["run", fixture.base.pathOf(DRAFT_SINGLE), "--cwd", "work/project"]],
    ];
    for (const [label, argv] of cases) {
      const result = await run(legs, argv);
      assert.equal(result.exitCode, 2, label);
      assert.equal(result.outcome?.["outcomeCategory"], "preflight-refused", label);
      assert.equal(result.outcome?.["verdict"], null, label + ": nothing ran, so no verdict");
      assert.equal(result.outcome?.["artifacts"], null, label + ": a refused preflight writes no report");
      assert.equal(result.outcome?.["calls"], 0, label + ": a refused preflight launches nothing");
      assert.match(String(result.outcome?.["message"]), /cwd/u, label);
    }
    assert.equal(existsSync(join(fixture.base.cwd, ".pi", "artifacts")), false, "no evidence tree was created");
  } finally {
    legs.dispose();
  }
});

test("an unmodelled capability exits 3 even when the expectation matched", async () => {
  const legs = makeExitLegs();
  try {
    const leg = legOf(legs, "exit-3");
    const result = await run(legs, ["run", leg.scenarioPath, "--cwd", legs.fixture.base.cwd]);
    assert.equal(result.exitCode, 3);
    assert.equal(result.outcome?.["outcomeCategory"], "unsupported");
    assert.equal(result.outcome?.["verdict"], "UNSUPPORTED", "an unmodelled capability outranks the checks");
    assert.equal(result.outcome?.["expectationMatched"], true);
    assertArtifacts(result.outcome ?? {}, "exit-3");
  } finally {
    legs.dispose();
  }
});

test("a runner fault exits 4 and names the fault", async () => {
  const legs = makeExitLegs();
  try {
    const leg = legOf(legs, "exit-4");
    const result = await run(legs, ["run", leg.scenarioPath, "--cwd", legs.fixture.base.cwd]);
    assert.equal(result.exitCode, 4);
    assert.equal(result.outcome?.["outcomeCategory"], "simulation-error");
    assert.equal(result.outcome?.["verdict"], "SIMULATION_ERROR");
    assert.deepEqual(result.outcome?.["faultCodes"], ["unknown-call"]);
    assert.match(String(result.outcome?.["message"]), /SIMULATION_ERROR/u, "the message names the verdict it could not trust");
    assertArtifacts(result.outcome ?? {}, "exit-4");
  } finally {
    legs.dispose();
  }
});

test("a report that cannot be written exits 4 and never claims PASS", async () => {
  const legs = makeExitLegs();
  try {
    const result = await run(legs, ["run", legs.fixture.base.pathOf(DRAFT_SINGLE), "--cwd", legs.fixture.base.cwd], {
      artifactsRoot: legs.blockedArtifactsRoot,
    });
    assert.equal(result.exitCode, 4);
    assert.equal(result.outcome?.["outcomeCategory"], "report-failed");
    assert.equal(result.outcome?.["verdict"], "PASS", "the verdict still happened; only its evidence is missing");
    assert.equal(result.outcome?.["artifacts"], null, "a verdict without artifacts is not evidence");
  } finally {
    legs.dispose();
  }
});

test("--json prints the structured outcome instead of prose", async () => {
  const legs = makeExitLegs();
  try {
    const result = await run(legs, ["run", legs.fixture.base.pathOf(DRAFT_SINGLE), "--cwd", legs.fixture.base.cwd, "--json"]);
    assert.equal(result.exitCode, 0);
    const parsed = JSON.parse(result.captured.out) as Record<string, unknown>;
    assert.equal(parsed["outcomeCategory"], "expectation-matched");
    assert.ok(parsed["scenarioIdentity"] !== null, "the machine channel carries the identity");
    assert.equal(result.captured.err, "", "the machine channel owns stdout and the human channel stays silent");
    assert.doesNotMatch(result.captured.out, /^outcome: /mu, "no prose in the machine channel");
  } finally {
    legs.dispose();
  }
});

test("a usage error is exit 2 with a structured usage-error outcome", async () => {
  const legs = makeExitLegs();
  try {
    const result = await run(legs, ["run"]);
    assert.equal(result.exitCode, 2);
    assert.equal(result.outcome?.["outcomeCategory"], "usage-error");
    assert.equal(result.outcome?.["verdict"], null, "nothing ran");
    assert.equal(result.outcome?.["expectationMatched"], null);
    assert.equal(result.outcome?.["artifacts"], null);
    assert.equal(result.outcome?.["scenarioIdentity"], null, "nothing ran, so no identity is invented");
    assert.match(String(result.outcome?.["message"]), /missing scenario path/u);
    assert.equal(result.captured.out, "", "the human channel is stderr; stdout stays empty without --json");
    assert.match(result.captured.err, /usage: pi-workflow-simulator run/u);
  } finally {
    legs.dispose();
  }
});

test("a usage error with --json still answers in the machine channel", async () => {
  const legs = makeExitLegs();
  try {
    const result = await run(legs, ["run", "--json"]);
    assert.equal(result.exitCode, 2);
    const parsed = JSON.parse(result.captured.out) as Record<string, unknown>;
    assert.equal(parsed["outcomeCategory"], "usage-error");
    assert.equal(parsed["exitCode"], 2);
    assert.match(result.captured.err, /missing scenario path/u, "the reason still reaches a human");
  } finally {
    legs.dispose();
  }
});
