import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PACKAGE_ROOT } from "../../src/catalog/paths.ts";
import { resolveCatalogReference } from "../../src/catalog/resolve.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import { ROOT, makeRunRoot, packagePath, ran } from "./r14-r15-pack.ts";
import {
  REPORT_MISSING_CASE,
  REPORT_MISSING_LEGS,
  packageRelative,
  publishedCaseOf,
  publishedWitnessOf,
  readPublished,
  receiptOf,
  requirePublishedCase,
  teethControlOf,
  type PublishedCase,
} from "./report-missing-legs.ts";

/**
 * The `report-missing` carrier legs (pi-workflow-simulator#66 B1-b and #74).
 *
 * #30 asked the JSON catalog for three things (comment 9499): a single source for the
 * report path, the review handed over as a *file pointer*, and **an independent
 * report-missing scenario**. The first two shipped with the R14/R15 migration
 * (`the-merge-uses-the-carried-review-as-evidence`, `worker-gets-the-carried-path` /
 * `reviewer-gets-the-same-path`). The third did not, and **both** published targets
 * carry a `REPORT_MISSING` branch: a *separate* refusal reason for "the receipt points
 * at another report", deliberately not collapsed into "the verdict line did not parse"
 * (`targets/wayfinder-loop.js`, `targets/lm-delivery-loop.js`).
 *
 * #66 wrote this file against the a552 leg only. #74's finding was that the same
 * criterion on the *second* carrier (`lm-delivery-loop.js`'s `reportMissing()`) could be
 * broken without turning anything red, because no case ever executed it. So the file is
 * now a loop over the census in `report-missing-legs.ts`, and every claim below is
 * measured once per carrier - plus one walk of the published catalog that proves the
 * census is the whole population rather than a list kept beside it.
 *
 * It is written against the **published bytes** (the pack, the witness and the
 * receipt), so it measures the evidence that ships rather than a fixture the test
 * builds for itself. It does not duplicate `catalog-corpus-replay.test.ts`: the replay
 * proves the case lands on its declared verdict, while these five claims are about the
 * *shape* of the proof - the refusal really happened, the case still asserts it, the
 * witness is the same trajectory with the criterion collapsed, and the receipt is a
 * real rerun.
 */

/** Directories inside a family that carry evidence, not carriers. */
const NON_CARRIER = new Set(["witnesses", "teeth", "targets", "provenance"]);

/**
 * The zero-count checks a leg may publish: a stage prefix and the assertion that pins it.
 * `leg.downstreamPrefixes` says which of them that carrier's case must carry, so the
 * requirement is data (a leg cannot quietly drop its repair zero) without inventing an
 * assertion the a552 leg never published.
 */
const ZERO_DOWNSTREAM_CHECKS: readonly { readonly prefix: string; readonly name: string }[] = [
  { prefix: "fix", name: "no-repair-round-is-dispatched" },
  { prefix: "integrate", name: "no-integration-phase-is-dispatched" },
];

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

/** Every carrier in the published catalog that declares a case named `report-missing`. */
function publishedReportMissingCases(): readonly string[] {
  const found: string[] = [];
  const visit = (dir: string, family: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!NON_CARRIER.has(entry.name)) visit(path, family);
        continue;
      }
      if (!entry.name.endsWith(".pack.json") && !entry.name.endsWith(".scenario.json")) continue;
      const document = JSON.parse(readFileSync(path, "utf8")) as {
        readonly meta?: { readonly carrier?: string; readonly name?: string };
        readonly cases?: readonly { readonly name: string }[];
      };
      const carrier = String(document.meta?.carrier ?? document.meta?.name ?? "");
      const cases = document.cases;
      if (cases === undefined) {
        // A single scenario is its own case; only a document *named* report-missing counts.
        if (entry.name === REPORT_MISSING_CASE + ".scenario.json") found.push(family + "/" + carrier);
        continue;
      }
      if (cases.some((entryCase) => entryCase.name === REPORT_MISSING_CASE)) found.push(family + "/" + carrier);
    }
  };
  for (const family of readdirSync(join(ROOT, "scenarios", "catalog"), { withFileTypes: true })) {
    if (family.isDirectory()) visit(join(ROOT, "scenarios", "catalog", family.name), family.name);
  }
  return found.sort();
}

for (const leg of REPORT_MISSING_LEGS) {
  const label = "[" + leg.carrier + "] ";

  test(label + "the published report-missing case really stops on the mismatched receipt", async () => {
    const published = requirePublishedCase(leg);
    const fixture = makeRunRoot();
    try {
      const outcome = await runJsonScenarioCase({
        path: packagePath(leg.document),
        case: REPORT_MISSING_CASE,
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
      assert.deepEqual(launches, [leg.workKey, leg.reviewKey], "nothing may be dispatched after the refusal (a 'fix' launch here would mean the barrier leaked)");

      // And the trajectory really is the mismatched-receipt one: the review returned a
      // reference to another round's report while the launch was bound to this round's.
      const review = published.results.find((entry) => entry.when.key === leg.reviewKey);
      assert.equal(review?.return["outputReference"], leg.receivedReportPath, leg.carrier + ": the receipt must name another round's report");
      assert.notEqual(leg.receivedReportPath, leg.boundReportPath, "fixture precondition: the two paths must differ, or nothing is mismatched");
    } finally {
      fixture.dispose();
    }
  });

  test(label + "the case still asserts the refusal it observes, and the binding it refuses against", () => {
    const published: PublishedCase = requirePublishedCase(leg);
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
    assert.deepEqual(binding?.with["expected"], leg.boundReportPath);

    for (const prefix of leg.downstreamPrefixes) {
      const known = ZERO_DOWNSTREAM_CHECKS.find((entry) => entry.prefix === prefix);
      assert.notEqual(known, undefined, leg.carrier + ": unknown downstream prefix '" + prefix + "' in the census row");
      const found = byName.get(known?.name ?? "");
      assert.notEqual(found, undefined, "the leg must assert that the refusal dispatches no '" + prefix + "' launch");
      assert.equal(found?.predicate, "launch.count@1", found?.name + " must count launches");
      assert.equal(found?.with["keyPrefix"], prefix, found?.name + " must count the '" + prefix + "' prefix");
      assert.equal(found?.with["expected"], 0, found?.name + " must pin the count at zero");
    }

    // The launch sequence is pinned as an *exact* list, so "zero downstream launches"
    // is not a vacuous zero: a third launch of any kind reds this check.
    const sequence = byName.get("the-bound-path-holds-no-report");
    assert.deepEqual(
      sequence?.with["expected"],
      [
        { key: leg.workKey, occurrence: 1 },
        { key: leg.reviewKey, occurrence: 1 },
      ],
      "the case must pin the exact two launches of the mismatched trajectory",
    );

    const control = teethControlOf(leg);
    assert.equal(control?.kind, "defect-reproduction", "the leg reproduces a defect, so its control must be declared as one");
    assert.equal(control?.scenario, leg.witnessReference);
    assert.equal(control?.report, leg.receiptDocument);
    assert.deepEqual(
      [...(control?.failedChecks ?? [])].sort(),
      ["missing-report-is-treated-as-an-unparsed-verdict/rejection", "missing-report-is-treated-as-an-unparsed-verdict/status"],
      "the control must declare the two claims the collapse would make true, and nothing else",
    );
  });

  test(label + "the witness is the same trajectory with the two refusal reasons collapsed, and it reruns to its declared set", async () => {
    const published = requirePublishedCase(leg);
    const { witness } = publishedWitnessOf(leg);

    // Same bytes, same target: the only difference is the criterion under test.
    assert.deepEqual(witness.results, published.results, "the witness must replay the exact trajectory of the case, or the differential compares two different worlds");
    assert.equal(witness.target.path, readPublished<{ target: { path: string } }>(leg.document).target.path);

    const collapsed = witness.checks.find((check) => check.name.endsWith("/status"));
    assert.equal(collapsed?.with["expected"], "REVIEW_UNPARSED", "the witness must claim the missing report is merely an unparsed verdict");
    const collapsedReason = witness.checks.find((check) => check.name.endsWith("/rejection"));
    assert.equal(collapsedReason?.with["expected"], "verdict-unparsed");

    const fixture = makeRunRoot();
    try {
      const outcome = await runJsonScenarioCase({ path: publishedWitnessOf(leg).path, cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} });
      const result = ran(outcome).run;
      const measured = [...result.expectation.failedChecks].sort();
      const declared = [...(witness.expect.failedChecks ?? [])].sort();

      assert.equal(result.verdict, "VIOLATION", "collapsing report-missing into an unparsed verdict must be a violation on the current target");
      assert.deepEqual(measured, declared, "the witness's declared failure set must be the set the rerun really produced");
      assert.ok(measured.length > 0, "a witness that fails nothing proves nothing");
      // Precisely the two claims that the collapse would make true: nothing else.
      assert.deepEqual(measured, (teethControlOf(leg)?.failedChecks ?? []).slice().sort(), "the case's control must declare the same set the witness reds on");
      assert.deepEqual(
        measured,
        ["missing-report-is-treated-as-an-unparsed-verdict/rejection", "missing-report-is-treated-as-an-unparsed-verdict/status"],
        "the collapse must red exactly on the reason and the status, not on the trajectory",
      );
    } finally {
      fixture.dispose();
    }
  });

  test(label + "the published receipt is a real receipt of that rerun, not a transcription of the witness", async () => {
    const control = teethControlOf(leg);
    assert.notEqual(control, undefined, "the case must publish a teeth control");
    const { witness, path } = publishedWitnessOf(leg);
    const receipt = receiptOf(leg);
    assert.equal(receipt["reference"], control?.scenario);
    assert.equal(receipt["caseName"], null, "a single-scenario witness has no pack case");
    assert.equal(receipt["witnessPath"], packageRelative(path));
    // The census row and the product's own resolver must name the same witness document:
    // the row is the table's copy of that fact, so this is where the two are reconciled.
    assert.equal(packageRelative(path), leg.witnessDocument, leg.carrier + ": the census row and the product locator must name the same witness document");
    assert.equal(receipt["witnessSha256"], createHash("sha256").update(readFileSync(path)).digest("hex"), "the receipt must hash the witness bytes that ship");
    assert.equal(receipt["verdict"], witness.expect.verdict);
    assert.equal(receipt["decisionRef"], leg.decisionRef, "the receipt must cite the ticket that added this leg");

    const declaredByWitness = [...(witness.expect.failedChecks ?? [])].sort();
    assert.deepEqual([...(receipt["declaredFailedChecks"] as readonly string[])].sort(), declaredByWitness, "a receipt that disagrees with its witness is not evidence");

    const fixture = makeRunRoot();
    try {
      const result = ran(await runJsonScenarioCase({ path, cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} })).run;
      const measured = [...result.expectation.failedChecks].sort();
      assert.deepEqual([...(receipt["failedChecks"] as readonly string[])].sort(), measured, "the receipt must record what the rerun produced");
      assert.deepEqual([...(receipt["declaredFailedChecks"] as readonly string[])].sort(), measured, "a receipt that disagrees with itself is not evidence");
      assert.deepEqual(declaredByWitness, measured);
    } finally {
      fixture.dispose();
    }
  });

  test(label + "the new case is discoverable through the published catalog index", () => {
    requirePublishedCase(leg);
    const catalogId = "workflow-verdict-routing/" + leg.carrier + "--" + REPORT_MISSING_CASE;
    const resolved = resolveCatalogReference({ packageRoot: PACKAGE_ROOT, catalogId });
    assert.equal(resolved.ok, true, catalogId + " does not resolve: " + JSON.stringify(resolved));
    if (!resolved.ok) return;
    assert.equal(resolved.resolved.path, packagePath(leg.document));
    assert.equal(resolved.resolved.caseName, REPORT_MISSING_CASE);
  });
}

test("the census is the whole population of report-missing carriers, not a list beside it", () => {
  // The domain is walked from the published tree, so a third carrier that ships the
  // refusal branch without a row here reds by name - which is exactly #74's defect
  // class (a carrier whose REPORT_MISSING branch no case ever executed).
  const published = publishedReportMissingCases();
  const censused = REPORT_MISSING_LEGS.map((leg) => "workflow-verdict-routing/" + leg.carrier).sort();
  assert.deepEqual(published, censused, "every published report-missing carrier must have a census row, and every row must name a published carrier");
  assert.ok(published.length >= 2, "the family publishes the refusal on both targets, so a census with one row is the #74 defect again");
  // Both rows must resolve to a real case right now, not just to a name in a table.
  for (const leg of REPORT_MISSING_LEGS) {
    assert.notEqual(publishedCaseOf(leg), undefined, leg.document + " must publish the case its row claims");
  }
});
