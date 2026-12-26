import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { checkTeeth } from "../../src/lifecycle/teeth.ts";
import type { DocumentTeeth, TeethTarget } from "../../src/lifecycle/types.ts";
import type { JsonScenarioTeeth } from "../../src/scenario/json/types.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import {
  ALL_LEGS,
  LEGS,
  caseOf,
  failedChecksOf,
  makeRunRoot,
  packagePath,
  productLocator,
  ran,
  runCase,
  teethControlOf,
  witnessTarget,
  type MigrationLeg,
} from "./r14-r15-pack.ts";

/**
 * R14/R15 pack teeth (lane C1, pi-workflow-simulator#64).
 *
 * The migration differential proves the JSON case *passes* where the TS leg
 * passes. That is half a proof: a check that can never fail would satisfy it just
 * as well. This file closes the other half through the **product's own gate**:
 *
 * 1. every published teeth control is resolved by the product locator
 *    (scenarios/catalog + scenarios/candidates) - the same scan checkTeeth uses, so
 *    a control that no consumer can resolve fails here first; `ALL_LEGS` is the
 *    published population: C1's 30 migrated legs, the two late R15 legs #75
 *    back-filled from main `db168ba` (they are not re-anchored, see r14-r15-pack.ts)
 *    and the two late R14 legs #76 back-filled from main `17b8cd0`;
 * 2. checkTeeth reruns all of them and compares each observed failure set with the
 *    declared one (a teeth run is a read; the gate also hashes the file before and
 *    after);
 * 3. every published report pointer is a real receipt of that rerun - same
 *    reference, case, verdict and failure set - so an evidence pointer can never
 *    dangle;
 * 4. two legs additionally reproduce a *behavioural* carrier defect, and the JSON
 *    case must red on the same mechanism the TS leg reds on.
 */

function legOf(carrier: string, caseName: string): MigrationLeg {
  const found = ALL_LEGS.find((leg) => leg.carrier === carrier && leg.caseName === caseName);
  if (found === undefined) throw new Error("no leg " + carrier + "/" + caseName);
  return found;
}

/** The behavioural defects: the case whose review output flips to PASS in its witness. */
const DEFECTS: readonly { readonly leg: MigrationLeg; readonly carrier: string; readonly caseName: string; readonly why: string }[] = [
  {
    leg: legOf("wayfinder-a552", "stall-identity"),
    carrier: "wayfinder-a552",
    caseName: "stall-identity",
    why: "a repeated mechanism that the reviewer suddenly passes must be a violation, not a pass",
  },
  {
    leg: legOf("delivery", "capped"),
    carrier: "delivery",
    caseName: "capped",
    why: "the last round of a capped lane passing instead of exhausting the cap must be a violation",
  },
];

/** Every document's teeth blocks, in the shape checkTeeth consumes. */
function publishedTeeth(): readonly DocumentTeeth[] {
  return ALL_LEGS.map((leg) => ({ caseName: leg.isPack ? leg.caseName : null, teeth: caseOf(leg)["teeth"] as JsonScenarioTeeth }));
}

/** One witness rerun, keyed by the reference the published control names. */
interface WitnessRun {
  readonly verdict: string;
  readonly failedChecks: readonly string[];
  readonly caseName: string | null;
}

let witnessRuns: Map<string, WitnessRun> | null = null;

/** Reruns every published witness the way the gate does; cached so tests share one truth. */
async function runEveryWitness(): Promise<Map<string, WitnessRun>> {
  if (witnessRuns !== null) return witnessRuns;
  const runs = new Map<string, WitnessRun>();
  const root = makeRunRoot();
  try {
    for (const leg of ALL_LEGS) {
      const target = witnessTarget(leg);
      const outcome = await runJsonScenarioCase({
        path: target.path,
        ...(target.caseName === null ? {} : { case: target.caseName }),
        cwd: root.cwd,
        homeDir: root.homeDir,
        env: {},
      });
      const result = ran(outcome);
      runs.set(teethControlOf(leg).scenario, { verdict: result.run.verdict, failedChecks: failedChecksOf(result.run), caseName: target.caseName });
    }
  } finally {
    root.dispose();
  }
  witnessRuns = runs;
  return runs;
}

test("every published teeth control is resolvable through the product locator", async () => {
  const locate = productLocator();
  const seen = new Set<string>();
  for (const leg of ALL_LEGS) {
    const control = teethControlOf(leg);
    const target = locate(control.scenario);
    assert.notEqual(
      target,
      null,
      leg.carrier + "--" + leg.caseName + ": the published control names " + control.scenario + ", which no catalog or candidate document publishes",
    );
    assert.equal(existsSync(target?.path ?? ""), true, "the resolved witness file must exist: " + String(target?.path));
    assert.equal(seen.has(control.scenario), false, "two cases cannot share one witness reference: " + control.scenario);
    seen.add(control.scenario);
  }
  assert.equal(seen.size, ALL_LEGS.length, "one witness per published case");
  await runEveryWitness();
});

test("the promotion teeth gate reruns every published control and matches every declared set", async (t) => {
  const root = makeRunRoot();
  try {
    const gate = await checkTeeth({
      teeth: publishedTeeth(),
      locate: productLocator(),
      run: async (target: TeethTarget) => {
        const outcome = await runJsonScenarioCase({
          path: target.path,
          ...(target.caseName === null ? {} : { case: target.caseName }),
          cwd: root.cwd,
          homeDir: root.homeDir,
          env: {},
        });
        if (outcome.status !== "ran") {
          return { ok: false as const, refusal: { code: "teeth-run-failed" as const, message: "the witness did not run: " + outcome.status, path: target.path } };
        }
        return { ok: true as const, verdict: outcome.result.run.verdict, failedChecks: outcome.result.run.expectation.failedChecks };
      },
    });
    assert.equal(gate.ok, true, "the teeth gate refused: " + JSON.stringify(gate));
    if (!gate.ok) return;
    assert.equal(gate.value.length, ALL_LEGS.length, "the gate must rerun one control per published case");
    // Derived, not spelled out: a hard-coded "(30 C1 + 2 late)" would keep claiming 30 after
    // the census grows (review round 0 N4), and #76 added two more legs to the table.
    t.diagnostic(
      "teeth census: " +
        gate.value.length +
        " controls rerun over " +
        ALL_LEGS.length +
        " published cases (" +
        LEGS.length +
        " legs in the migration table + " +
        (ALL_LEGS.length - LEGS.length) +
        " late R15 legs)",
    );
    for (const rerun of gate.value) {
      assert.equal(rerun.sha256Before, rerun.sha256After, "a teeth rerun must be a read: " + rerun.reference);
      assert.notEqual(rerun.failedChecks.length, 0, "a witness that fails nothing proves nothing: " + rerun.reference);
    }
  } finally {
    root.dispose();
  }
});

test("every published teeth report pointer is a real receipt of its own rerun", async () => {
  const runs = await runEveryWitness();
  for (const leg of ALL_LEGS) {
    const control = teethControlOf(leg);
    const reportPath = packagePath(control.report);
    assert.equal(existsSync(reportPath), true, "the published control points at a report that does not exist: " + control.report);
    const receipt = JSON.parse(readFileSync(reportPath, "utf8")) as {
      readonly reference?: unknown;
      readonly caseName?: unknown;
      readonly verdict?: unknown;
      readonly failedChecks?: unknown;
    };
    const observed = runs.get(control.scenario);
    assert.notEqual(observed, undefined, "the witness was never rerun: " + control.scenario);
    assert.equal(receipt.reference, control.scenario, "the receipt names a different witness: " + control.report);
    assert.equal(receipt.caseName, observed?.caseName ?? null, "the receipt names a different case: " + control.report);
    assert.equal(receipt.verdict, observed?.verdict, "the receipt records a different verdict: " + control.report);
    assert.deepEqual(receipt.failedChecks, observed?.failedChecks, "the receipt is stale: " + control.report);
    assert.deepEqual(receipt.failedChecks, [...control.failedChecks].sort(), "the receipt and the declared set disagree: " + control.report);
  }
});

test("a behavioural carrier defect reds the declared mechanism on the JSON side", async (t) => {
  // The retired version compared a mutated *TypeScript* leg with the published JSON
  // witness, one side per language. The TypeScript side is gone (C5), so what is left
  // is the half that always carried the evidence: the published witness, rerun here,
  // must red exactly the checks its control declares - and the control must be
  // declared as a defect reproduction rather than as a random mutation.
  for (const defect of DEFECTS) {
    await t.test("defect on " + defect.carrier + "--" + defect.caseName, async () => {
      const fixture = makeRunRoot();
      try {
        const json = ran(await runCase(defect.leg, { ...fixture, mutation: true }));
        assert.equal(json.run.verdict, "VIOLATION", defect.why);
        const jsonFailed = failedChecksOf(json.run);
        assert.ok(jsonFailed.length > 0, "a VIOLATION must name the checks it red");

        const control = teethControlOf(defect.leg);
        assert.equal(control.kind, "defect-reproduction", "the behavioural witness must be declared as a defect reproduction");
        assert.deepEqual([...control.failedChecks].sort(), jsonFailed, defect.caseName + ": the catalog's declared teeth set must be the set the rerun really produced");
      } finally {
        fixture.dispose();
      }
    });
  }
});
