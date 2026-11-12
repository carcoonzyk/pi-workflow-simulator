import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PACKAGE_ROOT, resolveCatalogReference } from "../../src/catalog/index.ts";
import type { JsonScenarioTeeth } from "../../src/scenario/json/types.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import { makeRunRoot, packagePath, productLocator, ran } from "./r14-r15-pack.ts";

/**
 * The `report-missing` carrier case (pi-workflow-simulator#66 B1-b, closing #30's
 * third condition from comment 9499).
 *
 * #30 asked for three things in the JSON catalog: a single source for the report
 * path, the review handed over as a *file pointer*, and **an independent
 * report-missing scenario**. The first two shipped with the R14/R15 migration
 * (`the-merge-uses-the-carried-review-as-evidence`,
 * `worker-gets-the-carried-path` / `reviewer-gets-the-same-path`). The third did
 * not, and both published targets carry a `REPORT_MISSING` branch that nothing
 * ever executed: a *separate* refusal reason for "the receipt points at another
 * report", deliberately not collapsed into "the verdict line did not parse"
 * (targets/wayfinder-loop.js:684-690).
 *
 * This file is that leg's guard. It is written against the **published bytes**
 * (the pack, the witness and the receipt), so it measures the evidence that
 * ships rather than a fixture the test builds for itself. It does not duplicate
 * `catalog-corpus-replay.test.ts`: the replay proves the case lands on its
 * declared verdict, while these four claims are about the *shape* of the proof -
 * the refusal really happened, the case still asserts it, the witness is the
 * same trajectory with the criterion collapsed, and the receipt is a real rerun.
 */

const CARRIER = "scenarios/catalog/workflow-verdict-routing/wayfinder-a552.pack.json";
const CASE_NAME = "report-missing";
const WORK_KEY = "work-A0-pgclean-w2a-a552-v1-R0";
const REVIEW_KEY = "review-A0-pgclean-w2a-a552-v1-R0";
const BOUND = "/mnt/tmp/tmp/a552/A0/reports/review-round-0.md";
const RECEIVED = "/mnt/tmp/tmp/a552/A0/reports/review-round-1.md";

interface PublishedCheck {
  readonly name: string;
  readonly predicate: string;
  readonly with: Record<string, unknown>;
}

interface PublishedCase {
  readonly name: string;
  readonly results: readonly { readonly when: { readonly key: string }; readonly return: Record<string, unknown> }[];
  readonly checks: readonly PublishedCheck[];
  readonly expect: { readonly verdict: string; readonly failedChecks?: readonly string[] };
  readonly teeth: JsonScenarioTeeth;
}

interface PublishedWitness {
  readonly meta: { readonly name: string };
  readonly target: { readonly path: string; readonly sha256: string };
  readonly results: PublishedCase["results"];
  readonly checks: readonly PublishedCheck[];
  readonly expect: { readonly verdict: string; readonly failedChecks?: readonly string[] };
  readonly teeth: JsonScenarioTeeth;
}

function readJson<T>(relativeOrAbsolute: string): T {
  return JSON.parse(readFileSync(packagePath(relativeOrAbsolute), "utf8")) as T;
}

function publishedCase(): PublishedCase {
  const pack = readJson<{ cases: PublishedCase[] }>(CARRIER);
  const found = pack.cases.find((entry) => entry.name === CASE_NAME);
  assert.notEqual(found, undefined, "the pack must publish a case named " + CASE_NAME + ": it is #30's third closeout condition");
  return found as PublishedCase;
}

/** The witness named by the published control, as the product's own resolver finds it. */
function witnessControl(): { scenario: string; report: string; failedChecks: readonly string[]; kind: string } {
  const control = publishedCase().teeth.controls?.[0];
  assert.notEqual(control, undefined, "the case must publish a teeth control, otherwise nothing proves the refusal is falsifiable");
  return control as { scenario: string; report: string; failedChecks: readonly string[]; kind: string };
}

function witnessOf(): { witness: PublishedWitness; path: string } {
  const resolved = productLocator()(witnessControl().scenario);
  assert.notEqual(resolved, null, "no catalog or candidate document publishes " + witnessControl().scenario);
  const path = (resolved as { path: string }).path;
  return { witness: readJson<PublishedWitness>(path), path };
}

/** The returned value of a run, narrowed to the lane fields this leg asserts. */
interface LaneFacts {
  readonly ok: boolean;
  readonly status: string;
  readonly verdict: string;
  readonly rounds: number;
  readonly rejection: string;
}

function laneFacts(outcome: Awaited<ReturnType<typeof runJsonScenarioCase>>): { readonly lane: LaneFacts; readonly runOk: boolean; readonly launches: readonly string[] } {
  const result = ran(outcome).run;
  assert.notEqual(result.kernel, null, "the kernel must have run: the refusal is produced by the target, not by a preflight error");
  const kernel = result.kernel as { readonly value?: unknown; readonly calls: readonly { readonly key: string }[] };
  const value = kernel.value as { readonly ok?: unknown; readonly results?: readonly LaneFacts[] } | undefined;
  const lane = value?.results?.[0];
  assert.notEqual(lane, undefined, "the target must return a lane result");
  return {
    lane: lane as LaneFacts,
    runOk: value?.ok === true,
    launches: kernel.calls.map((call) => call.key),
  };
}

test("the published report-missing case really stops on the mismatched receipt", async () => {
  const fixture = makeRunRoot();
  try {
    const outcome = await runJsonScenarioCase({
      path: packagePath(CARRIER),
      case: CASE_NAME,
      cwd: fixture.cwd,
      homeDir: fixture.homeDir,
      env: {},
    });
    const { lane, runOk, launches } = laneFacts(outcome);
    const result = ran(outcome).run;

    assert.equal(result.verdict, "PASS", "the case's own checks must accept this trajectory, and they red on: " + result.expectation.failedChecks.join(", "));
    assert.deepEqual([...result.expectation.failedChecks], []);
    // The refusal itself: the receipt named another round's file, so the bound path
    // holds no report - and that is its own reason, not a parse failure.
    assert.equal(lane.status, "REPORT_MISSING");
    assert.equal(lane.rejection, "report-missing");
    assert.equal(lane.verdict, "UNKNOWN", "no verdict line was accepted from the missing report, so the lane's verdict was never set");
    assert.equal(lane.ok, false);
    assert.equal(runOk, false, "a missing report is never a pass");
    assert.equal(lane.rounds, 0, "the refusal ends the lane before a repair round exists");
    assert.deepEqual(launches, [WORK_KEY, REVIEW_KEY], "nothing may be dispatched after the refusal (a 'fix' launch here would mean the barrier leaked)");
  } finally {
    fixture.dispose();
  }
});

test("the case still asserts the refusal it observes, and the binding it refuses against", () => {
  const published = publishedCase();
  const byName = new Map(published.checks.map((check) => [check.name, check]));
  const expected: readonly { readonly name: string; readonly path: string; readonly op: string; readonly value: unknown }[] = [
    { name: "a-mismatched-receipt-is-a-named-refusal/status", path: "/results/0/status", op: "equals", value: "REPORT_MISSING" },
    { name: "a-mismatched-receipt-is-a-named-refusal/rejection", path: "/results/0/rejection", op: "equals", value: "report-missing" },
    // The two reasons are separate by contract; this is the assertion that says so.
    { name: "a-mismatched-receipt-is-a-named-refusal/not-verdict-unparsed", path: "/results/0/rejection", op: "notEquals", value: "verdict-unparsed" },
  ];
  for (const check of expected) {
    const found = byName.get(check.name);
    assert.notEqual(found, undefined, "the case must keep the assertion '" + check.name + "': deleting it leaves a passing case that no longer states the refusal");
    assert.equal(found?.with["path"], check.path, check.name + " must read " + check.path);
    assert.equal(found?.with["op"], check.op, check.name + " must use op '" + check.op + "'");
    assert.deepEqual(found?.with["expected"], check.value, check.name + " must assert the value the target really produces");
  }

  const binding = byName.get("the-review-was-bound-to-this-rounds-path");
  assert.notEqual(binding, undefined, "the leg must pin the path the review was *bound* to, so the mismatch is binding-versus-receipt and not two guesses");
  assert.equal(binding?.with["path"], "/output");
  assert.deepEqual(binding?.with["expected"], BOUND);

  const noRepair = byName.get("no-repair-round-is-dispatched");
  assert.notEqual(noRepair, undefined, "the leg must assert that the refusal dispatches no repair round");
  assert.equal(noRepair?.with["keyPrefix"], "fix");
  assert.equal(noRepair?.with["expected"], 0);

  // And the trajectory really is the mismatched-receipt one: the review returned a
  // reference to another round's report while the launch was bound to this round's.
  const review = published.results.find((entry) => entry.when.key === REVIEW_KEY);
  assert.equal(review?.return["outputReference"], RECEIVED);
  assert.notEqual(review?.return["outputReference"], BOUND);
});

test("the witness is the same trajectory with the two refusal reasons collapsed, and it reruns to its declared set", async () => {
  const published = publishedCase();
  const { witness } = witnessOf();

  // Same bytes, same target: the only difference is the criterion under test.
  assert.deepEqual(witness.results, published.results, "the witness must replay the exact trajectory of the case, or the differential compares two different worlds");
  assert.equal(witness.target.path, readJson<{ target: { path: string } }>(CARRIER).target.path);

  const collapsed = witness.checks.find((check) => check.name.endsWith("/status"));
  assert.equal(collapsed?.with["expected"], "REVIEW_UNPARSED", "the witness must claim the missing report is merely an unparsed verdict");
  const collapsedReason = witness.checks.find((check) => check.name.endsWith("/rejection"));
  assert.equal(collapsedReason?.with["expected"], "verdict-unparsed");

  const fixture = makeRunRoot();
  try {
    const outcome = await runJsonScenarioCase({ path: witnessOf().path, cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} });
    const result = ran(outcome).run;
    const measured = [...result.expectation.failedChecks].sort();
    const declared = [...(witness.expect.failedChecks ?? [])].sort();

    assert.equal(result.verdict, "VIOLATION", "collapsing report-missing into an unparsed verdict must be a violation on the current target");
    assert.deepEqual(measured, declared, "the witness's declared failure set must be the set the rerun really produced");
    assert.ok(measured.length > 0, "a witness that fails nothing proves nothing");
    // Precisely the two claims that the collapse would make true: nothing else.
    assert.deepEqual(measured, witnessControl().failedChecks.slice().sort(), "the case's control must declare the same set the witness reds on");
    assert.deepEqual(
      measured,
      ["missing-report-is-treated-as-an-unparsed-verdict/rejection", "missing-report-is-treated-as-an-unparsed-verdict/status"],
      "the collapse must red exactly on the reason and the status, not on the trajectory",
    );
  } finally {
    fixture.dispose();
  }
});

test("the published receipt is a real receipt of that rerun, not a transcription of the witness", async () => {
  const control = witnessControl();
  const { witness, path } = witnessOf();
  assert.equal(control.kind, "defect-reproduction", "the witness reproduces a defect, so it must be declared as one");

  const receipt = readJson<Record<string, unknown>>(control.report);
  assert.equal(receipt["reference"], control.scenario);
  assert.equal(receipt["caseName"], null, "a single-scenario witness has no pack case");
  assert.equal(receipt["witnessPath"], path.slice(PACKAGE_ROOT.length + 1).split("\\").join("/"));
  assert.equal(receipt["witnessSha256"], createHash("sha256").update(readFileSync(path)).digest("hex"), "the receipt must hash the witness bytes that ship");
  assert.equal(receipt["verdict"], witness.expect.verdict);

  const fixture = makeRunRoot();
  try {
    const result = ran(await runJsonScenarioCase({ path, cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} })).run;
    const measured = [...result.expectation.failedChecks].sort();
    assert.deepEqual(receipt["failedChecks"], measured, "the receipt must record what the rerun produced");
    assert.deepEqual(receipt["declaredFailedChecks"], measured, "a receipt that disagrees with itself is not evidence");
    assert.deepEqual([...(witness.expect.failedChecks ?? [])].sort(), measured);
  } finally {
    fixture.dispose();
  }
});

test("the new case is discoverable through the published catalog index", () => {
  const catalogId = "workflow-verdict-routing/wayfinder-a552--" + CASE_NAME;
  const resolved = resolveCatalogReference({ packageRoot: PACKAGE_ROOT, catalogId });
  assert.equal(resolved.ok, true, catalogId + " does not resolve: " + JSON.stringify(resolved));
  if (!resolved.ok) return;
  assert.equal(resolved.resolved.path, packagePath(CARRIER));
  assert.equal(resolved.resolved.caseName, CASE_NAME);
});
