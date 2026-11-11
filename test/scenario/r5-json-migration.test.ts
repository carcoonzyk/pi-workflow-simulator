/**
 * R5 migration differential and the predicate-admission reversal
 * (ticket #63; ruling #39 comment 9661).
 *
 * Two claims, both measured here against the real pipeline:
 *
 * 1. **parity** - each migrated catalog case reproduces its TypeScript leg: same
 *    execution outcome, same verdict, and the same failure set once the JSON check
 *    names are mapped back to the TS names (a JSON name is either the TS name or
 *    "<ts name>/<aspect>", the same convention the R14/R15 differential uses);
 * 2. **the reversal** - probe 5's broken premise (the interrupted lane settles) is
 *    a **VIOLATION** on the JSON side too, with exactly the three original failure
 *    names and no extras. Before the admission this exact trace came back as PASS
 *    with an empty failure set, which is the false green the three new predicates
 *    were admitted to close.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import stopLedger from "../../scenarios/r5/stop-ledger.ts";
import stopNoLedger from "../../scenarios/r5/stop-no-ledger.ts";
import timeoutLedger from "../../scenarios/r5/timeout-ledger.ts";
import timeoutNoLedger from "../../scenarios/r5/timeout-no-ledger.ts";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import { runScenario } from "../../src/scenario/index.ts";
import { runJsonScenarioCase, type RunJsonScenarioOutcome } from "../../src/scenario/run-json-case.ts";
import { renderAgentFile } from "../agents/fixtures.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const SCENARIOS = join(ROOT, "scenarios");
const FAMILY = "scenarios/catalog/interrupted-run-ledger";
const PACK_LEDGER = join(ROOT, FAMILY, "interrupt-ledger.pack.json");
const PACK_NO_LEDGER = join(ROOT, FAMILY, "interrupt-no-ledger.pack.json");
const BROKEN_PREMISE = join(ROOT, FAMILY, "witnesses/witness-broken-premise.scenario.json");

/** The four reads of the resume ledger; a missing ledger fails all of them. */
const LEDGER_FAILURES = [
  "continuation-carries-completed-ledger",
  "continuation-carries-completed-ledger/ok",
  "continuation-carries-completed-ledger/output",
  "continuation-carries-completed-ledger/single-entry",
];

/** The three failure names the TypeScript leg produces when the premise is false. */
const INTERRUPTION_FAILURES = [
  "interrupted-lane-stays-pending",
  "settled-and-pending-work-coexist",
  "interrupted-run-does-not-report-success",
];

interface Leg {
  readonly name: string;
  readonly path: string;
  readonly caseName: string;
  readonly tsFile: string;
  readonly tsModule: ScenarioDefinition;
}

const LEGS: readonly Leg[] = [
  { name: "stop-ledger", path: PACK_LEDGER, caseName: "stop-ledger", tsFile: "r5/stop-ledger.ts", tsModule: stopLedger },
  { name: "timeout-ledger", path: PACK_LEDGER, caseName: "timeout-ledger", tsFile: "r5/timeout-ledger.ts", tsModule: timeoutLedger },
  { name: "stop-no-ledger", path: PACK_NO_LEDGER, caseName: "stop-no-ledger", tsFile: "r5/stop-no-ledger.ts", tsModule: stopNoLedger },
  { name: "timeout-no-ledger", path: PACK_NO_LEDGER, caseName: "timeout-no-ledger", tsFile: "r5/timeout-no-ledger.ts", tsModule: timeoutNoLedger },
];

/** A project root both sides share: its own agents and home, with an explicit empty env. */
function makeRoot(): { readonly cwd: string; readonly homeDir: string; dispose(): void } {
  const root = mkdtempSync("/mnt/tmp/pws-r5-json-");
  const cwd = join(root, "work", "project");
  const homeDir = join(root, "home");
  mkdirSync(join(cwd, ".pi", "agents"), { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  for (const name of ["worker", "reviewer", "oracle"]) {
    writeFileSync(
      join(cwd, ".pi", "agents", name + ".md"),
      renderAgentFile([[ "name", name ], [ "description", name + " role for the R5 differential." ]]),
    );
  }
  return { cwd, homeDir, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** The JSON check-name convention: the TS name itself, or "<ts name>/<aspect>". */
function tsNameOf(jsonName: string, tsNames: readonly string[]): string | null {
  if (tsNames.includes(jsonName)) return jsonName;
  return tsNames.find((name) => jsonName.startsWith(name + "/")) ?? null;
}

function mappedFailure(jsonNames: readonly string[], tsNames: readonly string[]): readonly string[] {
  const mapped = jsonNames.map((name) => {
    const ts = tsNameOf(name, tsNames);
    assert.notEqual(ts, null, "the JSON failure " + name + " names no TS check");
    return ts as string;
  });
  return [...new Set(mapped)].sort();
}

function ran(outcome: RunJsonScenarioOutcome) {
  if (outcome.status !== "ran") assert.fail("the case did not run: " + outcome.status + " " + JSON.stringify(outcome));
  return outcome.result.run;
}

test("R5 parity: every migrated case reproduces its TypeScript leg", async () => {
  const root = makeRoot();
  try {
    for (const leg of LEGS) {
      const tsNames = Object.keys(leg.tsModule.checks);
      const ts = await runScenario({
        scenarioPath: join(SCENARIOS, leg.tsFile),
        cwd: root.cwd,
        homeDir: root.homeDir,
        env: {},
        scenarioModule: { default: leg.tsModule },
      });
      const json = ran(
        await runJsonScenarioCase({ path: leg.path, case: leg.caseName, cwd: root.cwd, homeDir: root.homeDir, env: {} }),
      );
      assert.equal(json.execution.outcome, ts.execution.outcome, leg.name + ": the execution outcome must match the TS leg");
      assert.equal(json.verdict, ts.verdict, leg.name + ": the verdict must match the TS leg");
      assert.deepEqual(
        mappedFailure(json.expectation.failedChecks, tsNames),
        [...ts.expectation.failedChecks].sort(),
        leg.name + ": the failed-check set must map back to the TS leg's own set",
      );
    }
  } finally {
    root.dispose();
  }
});

test("probe 5 reversed: the broken premise is a VIOLATION with exactly the original three failures", async () => {
  const root = makeRoot();
  try {
    const run = ran(
      await runJsonScenarioCase({ path: BROKEN_PREMISE, cwd: root.cwd, homeDir: root.homeDir, env: {} }),
    );
    // The premise is false, so the run really completes - the verdict may not come
    // from the runner failing to finish.
    assert.equal(run.execution.outcome, "completed", "the mutation only settles the interrupted lane; the run still completes");
    assert.equal(run.verdict, "VIOLATION", "a settled-and-pending trace is not a passing run");
    assert.deepEqual(
      [...run.expectation.failedChecks].sort(),
      [...INTERRUPTION_FAILURES].sort(),
      "exactly the three original failures, with no extra name and none missing",
    );
  } finally {
    root.dispose();
  }
});

test("every published R5 teeth receipt is the receipt of its own rerun", async () => {
  const { checkTeeth } = await import("../../src/lifecycle/teeth.ts");
  const { scanCatalog } = await import("../../src/lifecycle/locator.ts");
  const { createLocator } = await import("../../src/lifecycle/locator.ts");
  const root = makeRoot();
  try {
    const scanned = scanCatalog({ packageRoot: ROOT, candidatesRoot: join(SCENARIOS, "candidates"), catalogRoot: join(SCENARIOS, "catalog") });
    if (!scanned.ok) assert.fail("catalog scan refused: " + scanned.refusal.code + " " + scanned.refusal.message);
    const locate = createLocator(scanned.value);
    const teeth = [
      { caseName: "stop-ledger", teeth: { controls: [{ kind: "mutation", scenario: "interrupted-run-ledger/witness-stop-missing-ledger", report: FAMILY + "/teeth/stop-missing-ledger.json", failedChecks: LEDGER_FAILURES }] } },
      { caseName: "timeout-ledger", teeth: { controls: [{ kind: "mutation", scenario: "interrupted-run-ledger/witness-timeout-missing-ledger", report: FAMILY + "/teeth/timeout-missing-ledger.json", failedChecks: LEDGER_FAILURES }] } },
      { caseName: "broken-premise", teeth: { controls: [{ kind: "defect-reproduction", scenario: "interrupted-run-ledger/witness-broken-premise", report: FAMILY + "/teeth/broken-premise.json", failedChecks: INTERRUPTION_FAILURES }] } },
    ];
    const gate = await checkTeeth({
      teeth: teeth as never,
      locate,
      run: async (target) => {
        const outcome = await runJsonScenarioCase({
          path: target.path,
          ...(target.caseName === null ? {} : { case: target.caseName }),
          cwd: root.cwd,
          homeDir: root.homeDir,
          env: {},
        });
        if (outcome.status !== "ran") {
          return { ok: false, refusal: { code: "teeth-run-failed", message: "the rerun refused to start: " + outcome.status, path: target.path } };
        }
        return { ok: true, verdict: outcome.result.run.verdict, failedChecks: outcome.result.run.expectation.failedChecks };
      },
    });
    assert.equal(gate.ok, true, gate.ok ? "" : JSON.stringify(gate.refusal));
  } finally {
    root.dispose();
  }
});