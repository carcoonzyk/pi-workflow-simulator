import test from "node:test";
import assert from "node:assert/strict";
import { PREDICATE_REGISTRY } from "../../src/predicates/index.ts";
import type { PreflightResult } from "../../src/contracts/preflight.ts";
import { buildReportV2 } from "../../src/report/v2/build.ts";
import { scenarioRefSlug } from "../../src/report/v2/layout.ts";
import { validatePreflightV2 } from "../../src/report/v2/preflight.ts";
import type { ReportInputV2, ReportV2 } from "../../src/report/v2/types.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { DRAFT_SINGLE, makeV2Fixture } from "./v2-fixtures.ts";

/**
 * ReportV2 assembly and its identity invariants (identity #42 sections 3-4).
 *
 * Every case starts from a **real** A1+A2+A3 run and then breaks exactly one
 * identity fact. The assertion names the fact that has to be refused, so a guard
 * that disappears changes the failure from "refused, naming field X" to "built a
 * report", which no other assertion in the suite could hide.
 */
async function withInput(run: (input: ReportInputV2) => void | Promise<void>): Promise<void> {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    await run(await fixture.reportInput(DRAFT_SINGLE));
  } finally {
    fixture.dispose();
  }
}

/** The problems a refusal names, so an assertion can address the failing field. */
function problemsOf(error: unknown): readonly string[] {
  // #95 fix round 1: the class is module-internal, so the pin is the observable
  // shape a caller can branch on — the name and the problems it carries.
  assert.ok(error instanceof Error, `expected a ReportContractErrorV2, saw ${String(error)}`);
  assert.equal(error.name, "ReportContractErrorV2", `expected a ReportContractErrorV2, saw ${String(error)}`);
  return (error as Error & { readonly problems: readonly string[] }).problems;
}

test("a real JSON run becomes a ReportV2 whose identity halves agree", async () => {
  await withInput((input) => {
    const report = buildReportV2(input);
    assert.equal(report.reportSchemaVersion, 2);
    assert.deepEqual(report.scenario, input.identity, "the report quotes the identity the snapshot produced");
    assert.deepEqual(report.scenario, report.preflight.scenario, "report and preflight describe one scenario");
    assert.deepEqual(Object.keys(report.scenario).sort(), ["contractVersion", "path", "reference", "sha256", "sourceKind"]);
    assert.equal(report.scenario.contractVersion, 2);
    assert.equal(report.scenario.sourceKind, "draft");
    assert.equal(report.scenario.reference, "workflow-closeout/single-case");
    assert.equal(report.runtime.predicateRegistryDigest, PREDICATE_REGISTRY.digest(), "the registry identity is the published one");
    assert.match(report.runtime.predicateRegistryDigest, /^[0-9a-f]{64}$/u);
    assert.deepEqual(
      report.checks.map((check) => [check.name, check.predicate, check.status]),
      [["verdict-is-pass", "result.field@1", "passed"]],
      "every check carries the ID@version that judged it",
    );
    assert.equal(report.artifacts.reportPath, input.layout.reportPath, "the artifacts come from the layout, not a second composition");
    assert.deepEqual(validateReportV2(report).problems, []);
  });
});

test("every identity fact the builder can cross-check is refused when it disagrees", async () => {
  await withInput((input) => {
    const cases: readonly { readonly name: string; readonly patch: (value: ReportInputV2) => ReportInputV2; readonly problem: RegExp }[] = [
      {
        name: "the identity reference is not the document's meta",
        patch: (value) => ({ ...value, identity: { ...value.identity, reference: "other-family/other-name" } }),
        problem: /scenario\.reference/u,
      },
      {
        name: "the contract version moved",
        patch: (value) => ({ ...value, identity: { ...value.identity, contractVersion: 1 as unknown as 2 } }),
        problem: /contractVersion/u,
      },
      {
        name: "sourceKind is not the profile the realpath derives",
        patch: (value) => ({ ...value, identity: { ...value.identity, sourceKind: "catalog" } }),
        problem: /sourceKind/u,
      },
      {
        name: "the preflight names another scenario path",
        patch: (value) => ({ ...value, preflight: { ...value.preflight, scenario: { path: "/mnt/tmp/elsewhere.scenario.json", contractVersion: 1 } } }),
        problem: /preflight\.scenario\.path/u,
      },
      {
        name: "the preflight digested another target",
        patch: (value) => ({ ...value, preflight: { ...value.preflight, target: { ...value.preflight.target, sha256: "f".repeat(64) } } }),
        problem: /preflight\.target\.sha256/u,
      },
      {
        name: "the layout slug does not name the reference",
        patch: (value) => ({ ...value, layout: { ...value.layout, refSlug: "someone-else" } }),
        problem: /layout\.refSlug/u,
      },
      {
        name: "the layout digest is not the scenario sha",
        patch: (value) => ({ ...value, layout: { ...value.layout, scenarioSha256: "0".repeat(64) } }),
        problem: /layout\.scenarioSha256/u,
      },
      {
        name: "the layout target digest moved",
        patch: (value) => ({ ...value, layout: { ...value.layout, targetSha256: "0".repeat(64) } }),
        problem: /layout\.targetSha256/u,
      },
      {
        name: "the layout sourceKind moved",
        patch: (value) => ({ ...value, layout: { ...value.layout, sourceKind: "catalog" } }),
        problem: /layout\.sourceKind/u,
      },
      {
        name: "a check ran without its authored identity",
        patch: (value) => ({ ...value, checkIdentities: [] }),
        problem: /checks\.name/u,
      },
      {
        name: "an authored identity judged nothing",
        patch: (value) => ({ ...value, checkIdentities: [...value.checkIdentities, { name: "ghost", predicate: "launch.count@1" as never }] }),
        problem: /checks\.name/u,
      },
    ];
    for (const entry of cases) {
      assert.throws(() => buildReportV2(entry.patch(input)), (error: unknown) => {
        const problems = problemsOf(error);
        assert.ok(
          problems.some((problem) => entry.problem.test(problem)),
          `${entry.name}: expected a problem naming ${String(entry.problem)}, saw ${JSON.stringify(problems)}`,
        );
        return true;
      }, entry.name);
    }
  });
});

test("the pure validator refuses a report whose two identity copies disagree", async () => {
  await withInput((input) => {
    const report = buildReportV2(input);
    const tampered: readonly { readonly name: string; readonly value: unknown; readonly problem: RegExp }[] = [
      { name: "schema version", value: { ...report, reportSchemaVersion: 1 }, problem: /reportSchemaVersion/u },
      { name: "scenario sha", value: { ...report, scenario: { ...report.scenario, sha256: "0".repeat(64) } }, problem: /scenario/u },
      { name: "scenario sourceKind", value: { ...report, scenario: { ...report.scenario, sourceKind: "catalog" } }, problem: /scenario/u },
      { name: "scenario reference", value: { ...report, scenario: { ...report.scenario, reference: "x/y" } }, problem: /scenario/u },
      { name: "preflight copy", value: { ...report, preflight: { ...report.preflight, scenario: { ...report.preflight.scenario, sha256: "1".repeat(64) } } }, problem: /preflight/u },
      { name: "scenario path removed", value: { ...report, scenario: (({ path: _dropped, ...rest }) => rest)(report.scenario) }, problem: /scenario\.path/u },
      { name: "unknown top-level field", value: { ...report, verdict2: "PASS" }, problem: /verdict2/u },
    ];
    for (const entry of tampered) {
      const permission = validateReportV2(entry.value);
      assert.equal(permission.valid, false, entry.name);
      assert.ok(
        permission.problems.some((problem) => entry.problem.test(`${problem.path} ${problem.message}`)),
        `${entry.name}: expected a problem naming ${String(entry.problem)}, saw ${JSON.stringify(permission.problems)}`,
      );
    }
  });
});

test("a ReportV1 is not a ReportV2 and a ReportV2 is not a ReportV1", async () => {
  await withInput((input) => {
    const report: ReportV2 = buildReportV2(input);
    const projectedV1 = {
      reportSchemaVersion: 1,
      scenario: { path: report.scenario.path, contractVersion: 1 },
      target: report.target,
      runtime: report.runtime,
      preflight: { ...report.preflight, scenario: { path: report.scenario.path, contractVersion: 1 } },
      calls: report.calls,
      controls: report.controls,
      checks: report.checks,
      execution: report.execution,
      verdict: report.verdict,
      expectation: report.expectation,
      artifacts: report.artifacts,
    };
    assert.equal(validateReportV2(projectedV1).valid, false, "a V1 report can never be read as V2");
    // The reverse direction is checked by the V1 contract itself (schema version is exact).
    assert.equal(validateReportV2({ ...report, reportSchemaVersion: 1 }).valid, false);
  });
});

test("the preflight keeps its V1 evidence and replaces only the scenario half", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const input = await fixture.reportInput(DRAFT_SINGLE);
    // The composition is asserted on the only producer of a ReportV2: the assembly
    // itself (pi-workflow-simulator#95). A standalone "convert a V1 preflight"
    // helper had no production caller, and asserting through it made the tested
    // bytes a second definition of the substitution.
    const converted = buildReportV2(input).preflight;
    assert.deepEqual(converted.scenario, input.identity);
    const { scenario: _v1Scenario, ...v1Rest } = input.preflight;
    const { scenario: _v2Scenario, ...v2Rest } = converted;
    assert.deepEqual(v2Rest, v1Rest, "nothing but the scenario half moved");
    assert.deepEqual(validatePreflightV2(converted).problems, []);
    // A V1 preflight (contractVersion 1) is not a V2 preflight.
    assert.equal(validatePreflightV2(input.preflight as unknown as PreflightResult).valid, false);
    assert.equal(validatePreflightV2({ ...converted, scenario: { ...converted.scenario, reference: "not a reference" } }).valid, false);
  } finally {
    fixture.dispose();
  }
});

test("the layout and the report agree on where the evidence is", async () => {
  await withInput((input) => {
    const report = buildReportV2(input);
    assert.equal(input.layout.refSlug, scenarioRefSlug(report.scenario.reference));
    assert.equal(input.layout.scenarioSha256, report.scenario.sha256);
    assert.equal(input.layout.targetSha256, report.target.sha256);
    assert.equal(input.layout.sourceKind, report.scenario.sourceKind);
    for (const path of [report.artifacts.reportPath, report.artifacts.tracePath, report.artifacts.summaryPath]) {
      assert.ok(path.startsWith(`${input.layout.dir}/`), `${path} must live in ${input.layout.dir}`);
    }
  });
});
