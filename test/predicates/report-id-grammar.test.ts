/**
 * The ReportV2 check-record grammar must accept the registry it validates against
 * (found by the R6 migration, pi-workflow-simulator#63).
 *
 * `src/report/v2/validate.ts` used to check `checks[].predicate` with a name grammar
 * that rejected underscores, so `writes.no_overlap@1` - a published predicate since
 * #39 - could never appear in a valid ReportV2. The validator is now written against
 * the same set the registry publishes; this test is what keeps the two from drifting
 * again in either direction.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { PREDICATE_REGISTRY } from "../../src/predicates/index.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";

/** A minimal ReportV2 whose only interesting field is the check record. */
function reportWith(predicate: string): Record<string, unknown> {
  const digest = "a".repeat(64);
  return {
    reportSchemaVersion: 2,
    scenario: {
      path: "/mnt/tmp/repo/scenarios/catalog/family/carrier.scenario.json",
      contractVersion: 2,
      sha256: digest,
      sourceKind: "catalog",
      reference: "family/carrier",
    },
    target: { path: "/mnt/tmp/repo/scenarios/catalog/family/targets/target.js", sha256: digest },
    runtime: { name: "pi-workflow-simulator", version: "0.1.0", compatibilitySource: "vendored", predicateRegistryDigest: digest },
    preflight: {},
    calls: [],
    controls: [],
    checks: [{ name: "check", predicate, status: "passed" }],
    execution: { outcome: "completed", failureKind: null, partial: false },
    verdict: "PASS",
    expectation: { expectedVerdict: "PASS", failedChecks: [], matched: true },
    artifacts: { reportPath: "/mnt/tmp/a", tracePath: "/mnt/tmp/b", summaryPath: "/mnt/tmp/c" },
  };
}

test("every registered predicate id is accepted by the ReportV2 check grammar", () => {
  for (const id of PREDICATE_REGISTRY.ids()) {
    const problems = validateReportV2(reportWith(id));
    const complained = problems.problems.filter((problem) => problem.path === "checks[0].predicate");
    assert.deepEqual(complained, [], id + " is registered but ReportV2 refuses it: " + JSON.stringify(complained));
  }
});

test("the check grammar still refuses a bare name and a non-version", () => {
  for (const bad of ["launch.count", "launch.count@", "launch.count@0", "Launch.Count@1"]) {
    const problems = validateReportV2(reportWith(bad));
    assert.equal(
      problems.problems.some((problem) => problem.path === "checks[0].predicate"),
      true,
      "the grammar must refuse " + bad,
    );
  }
});
