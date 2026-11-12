import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { buildCatalogIndex } from "../../src/catalog/build.ts";
import { runCli } from "../../src/cli/index.ts";
import { passCheck } from "../scenario/compile/fixtures.ts";
import { reportLayoutV2 } from "../../src/report/v2/layout.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { catalogEvidence, makeV2Fixture, PINNED_NOW, PINNED_RUN_ID, type V2Fixture } from "../report/v2-fixtures.ts";
import { DEMO_PASS_SCENARIO, makeDeliveryFixture } from "./fixtures/index.ts";

/**
 * `run` on the JSON v2 pipeline (delivery contract #45 sections 1-4; ticket #53).
 *
 * These cases go through the real CLI entry (`runCli`), so the extension dispatch,
 * the selector rules, the identity layout and the report are exercised as one path
 * rather than as isolated units. The negative controls are the interesting half:
 * a report that cannot be written must be exit 4 with the verdict preserved and
 * `artifacts: null`, and a stale catalog entry must be exit 2 with zero launches.
 */
const DRAFT = "scenarios/drafts/incident/run-1/single.scenario.json";

/** Per-case teeth: a catalog pack must carry one per case (contract #43 section 1). */
function teethFor(reference: string): Record<string, unknown> {
  return {
    controls: [
      {
        kind: "mutation",
        scenario: reference,
        report: "scenarios/catalog/workflow-closeout/teeth/mutation.json",
        failedChecks: ["verdict-is-pass"],
      },
    ],
  };
}
const SILENT = { write: () => undefined, writeError: () => undefined };

async function run(fixture: V2Fixture, argv: readonly string[]) {
  const result = await runCli({
    argv,
    env: {},
    homeDir: fixture.base.homeDir,
    runId: PINNED_RUN_ID,
    now: PINNED_NOW,
    packageRoot: fixture.packageRoot,
    io: SILENT,
  });
  assert.ok(result.outcome !== null, "every run produces a structured outcome");
  return { exitCode: result.exitCode, outcome: result.outcome };
}

function fixtureWithDraft(): V2Fixture {
  const fixture = makeV2Fixture();
  fixture.base.write(DRAFT, fixture.base.single());
  return fixture;
}

test("a .scenario.json run lands in the identity directory and reads back as ReportV2", async () => {
  const fixture = fixtureWithDraft();
  try {
    const scenarioPath = fixture.base.pathOf(DRAFT);
    const { exitCode, outcome } = await run(fixture, ["run", scenarioPath, "--cwd", fixture.base.cwd]);
    assert.equal(exitCode, 0);
    assert.equal(outcome.outcomeCategory, "expectation-matched");
    assert.equal(outcome.verdict, "PASS");
    assert.ok(outcome.scenarioIdentity !== null);
    assert.equal(outcome.scenarioIdentity.sourceKind, "draft");
    assert.equal(outcome.scenarioIdentity.reference, "workflow-closeout/single-case");
    assert.equal(outcome.scenarioIdentity.path, scenarioPath);
    assert.ok(outcome.artifacts !== null);
    const layout = reportLayoutV2({
      root: `${fixture.base.cwd}/artifacts/runs`,
      identity: outcome.scenarioIdentity,
      targetDigest: targetShaOf(outcome.artifacts.reportPath),
      runId: PINNED_RUN_ID,
    });
    assert.equal(layout.reportPath, outcome.artifacts.reportPath, "the run landed in the identity directory the layout derives");
    assert.deepEqual(
      relative(`${fixture.base.cwd}/artifacts/runs`, outcome.artifacts.reportPath).split("/").slice(0, 2),
      ["draft", "workflow-closeout--single-case"],
      "artifacts/runs/<sourceKind>/<ref-slug>/...",
    );
    const report = JSON.parse(readFileSync(outcome.artifacts.reportPath, "utf8")) as Record<string, unknown>;
    assert.deepEqual(validateReportV2(report).problems, []);
    assert.equal(report["reportSchemaVersion"], 2);
    assert.deepEqual(report["scenario"], outcome.scenarioIdentity);
    assert.match(String((report["runtime"] as Record<string, unknown>)["predicateRegistryDigest"] ?? ""), /^[0-9a-f]{64}$/u);
  } finally {
    fixture.dispose();
  }
});

test("a report that cannot be written is exit 4 with the verdict kept and no artifacts", async () => {
  const fixture = fixtureWithDraft();
  try {
    const scenarioPath = fixture.base.pathOf(DRAFT);
    const first = await run(fixture, ["run", scenarioPath, "--cwd", fixture.base.cwd]);
    assert.ok(first.outcome.scenarioIdentity !== null);
    // Re-run into the *same* run id: the writer refuses to overwrite evidence, which
    // is exactly the report-failed path.
    const again = await run(fixture, ["run", scenarioPath, "--cwd", fixture.base.cwd]);
    assert.equal(again.exitCode, 4);
    assert.equal(again.outcome.outcomeCategory, "report-failed");
    assert.equal(again.outcome.verdict, "PASS", "the verdict still happened; only its evidence is missing");
    assert.equal(again.outcome.artifacts, null);
    assert.deepEqual(again.outcome.scenarioIdentity, first.outcome.scenarioIdentity, "the identity survives a report failure");
  } finally {
    fixture.dispose();
  }
});

test("a corrupt artifact path is detected by the read-back, not published", async () => {
  const fixture = fixtureWithDraft();
  try {
    const scenarioPath = fixture.base.pathOf(DRAFT);
    const first = await run(fixture, ["run", scenarioPath, "--cwd", fixture.base.cwd]);
    assert.ok(first.outcome.artifacts !== null && first.outcome.scenarioIdentity !== null);
    // A tampered report on disk cannot be re-published: the read-back re-derives the
    // layout from the report's own identity and refuses a moved file.
    const report = JSON.parse(readFileSync(first.outcome.artifacts.reportPath, "utf8")) as Record<string, unknown>;
    const tampered = { ...report, artifacts: { ...(report["artifacts"] as object), reportPath: "/mnt/tmp/elsewhere/report.json" } };
    writeFileSync(first.outcome.artifacts.reportPath, `${JSON.stringify(tampered, null, 2)}\n`);
    const layout = reportLayoutV2({
      root: `${fixture.base.cwd}/artifacts/runs`,
      identity: first.outcome.scenarioIdentity,
      targetDigest: String((report["target"] as Record<string, unknown>)["sha256"]),
      runId: PINNED_RUN_ID,
    });
    assert.equal(layout.reportPath, first.outcome.artifacts.reportPath);
    const { verifyReportV2Artifacts } = await import("../../src/report/v2/write.ts");
    assert.throws(
      () => verifyReportV2Artifacts(layout, { layout, report: first.outcome.artifacts === null ? (undefined as never) : (report as never), events: [], summary: "" }),
      /records|identity|layout/u,
    );
  } finally {
    fixture.dispose();
  }
});

test("a catalogId runs the published bytes and reports sourceKind catalog", async () => {
  const fixture = makeV2Fixture();
  try {
    const written = fixture.base.write("scenarios/catalog/workflow-closeout/one.scenario.json", { ...fixture.base.single(), ...catalogEvidence() });
    const sha = await sha256Of(written);
    fixture.writeIndex([{ reference: "workflow-closeout/single-case", path: relative(fixture.packageRoot, written), sha256: sha, case: "single-case" }]);
    const { exitCode, outcome } = await run(fixture, ["run", "--catalog-id", "workflow-closeout/single-case", "--cwd", fixture.base.cwd]);
    assert.equal(exitCode, 0, outcome.message);
    assert.equal(outcome.verdict, "PASS");
    assert.equal(outcome.scenarioIdentity?.sourceKind, "catalog");
    assert.ok(outcome.artifacts?.reportPath.includes("/catalog/workflow-closeout--single-case/") === true);
  } finally {
    fixture.dispose();
  }
});

test("a stale index entry is refused at run time instead of simulating old content", async () => {
  const fixture = makeV2Fixture();
  try {
    const written = fixture.base.write("scenarios/catalog/workflow-closeout/one.scenario.json", { ...fixture.base.single(), ...catalogEvidence() });
    fixture.writeIndex([{ reference: "workflow-closeout/single-case", path: relative(fixture.packageRoot, written), sha256: await sha256Of(written), case: "single-case" }]);
    // The published bytes change and the index is not rebuilt.
    writeFileSync(written, `${JSON.stringify({ ...fixture.base.single(), ...catalogEvidence(), args: { wave: "W2" } }, null, 2)}\n`);
    const { exitCode, outcome } = await run(fixture, ["run", "--catalog-id", "workflow-closeout/single-case", "--cwd", fixture.base.cwd]);
    assert.equal(exitCode, 2);
    assert.equal(outcome.outcomeCategory, "preflight-refused");
    assert.equal(outcome.artifacts, null, "a refused entry writes no evidence");
    assert.equal(outcome.calls, 0, "and launches nothing");
    assert.ok(outcome.issues.some((issue) => issue.message.includes("stale")), JSON.stringify(outcome.issues));
  } finally {
    fixture.dispose();
  }
});

test("the retired .ts path is refused by name instead of producing a report", async () => {
  // The hard cutover (pi-workflow-simulator#68) deleted the module loader and the
  // ReportV1 builder it fed. The same path that used to exit 0 with a V1 report now
  // exits 2 with the named refusal - and writes nothing.
  const fixture = fixtureWithDraft();
  try {
    const result = await runCli({
      argv: ["run", DEMO_PASS_SCENARIO, "--cwd", fixture.base.cwd],
      env: {},
      homeDir: fixture.base.homeDir,
      io: SILENT,
    });
    assert.equal(result.exitCode, 2);
    assert.equal(result.outcome?.outcomeCategory, "preflight-refused");
    assert.equal(result.outcome?.artifacts, null, "a refused input produces no report at all");
    assert.equal(result.outcome?.scenarioIdentity, null, "nothing was read, so no identity is invented");
    assert.match(result.outcome?.message ?? "", /scenario\.unsupported-format/u);
    assert.equal(existsSync(join(fixture.base.cwd, "artifacts")), false, "no evidence tree either");
  } finally {
    fixture.dispose();
  }
});

test("an unsupported extension is refused by name, not silently loaded", async () => {
  const fixture = fixtureWithDraft();
  try {
    // A .yaml path used to reach the legacy loader, which named the module
    // extensions it accepted. Now the format gate refuses it by name, before
    // anything is read: same exit code, a better reason.
    const path = `${fixture.base.cwd}/thing.yaml`;
    mkdirSync(fixture.base.cwd, { recursive: true });
    writeFileSync(path, "kind: Scenario\n");
    assert.equal(existsSync(path), true);
    const { exitCode, outcome } = await run(fixture, ["run", path, "--cwd", fixture.base.cwd]);
    assert.equal(exitCode, 2);
    assert.equal(outcome.outcomeCategory, "preflight-refused");
    assert.equal(outcome.issues[0]?.code, "unsupported-format", "the refusal is named, not a default branch");
    assert.match(outcome.message, /scenario\.unsupported-format/u);
    assert.match(outcome.message, /"\.yaml"/u, "the message carries the suffix it actually saw");
    assert.equal(outcome.artifacts, null);
  } finally {
    fixture.dispose();
  }
});

/** The target digest segment, read back from where the run put it. */
function targetShaOf(reportPath: string): string {
  const segments = reportPath.split("/");
  return segments[segments.length - 3] ?? "";
}

async function sha256Of(path: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

test("a catalogId that embeds a case runs that carrier case and refuses a second selection", async () => {
  const fixture = makeV2Fixture();
  try {
    // One pack, two cases, published as catalog evidence: contract #43 makes the
    // index carry one row per case, and `<family>/<carrier>--<case>` addresses one.
    fixture.base.write(
      "scenarios/catalog/workflow-closeout/carrier.pack.json",
      fixture.base.pack(
        [
          fixture.base.packCase("passing", { checks: [passCheck()], expect: { verdict: "PASS" }, teeth: teethFor("workflow-closeout/carrier--passing") }),
          fixture.base.packCase("failing", {
            results: [{ when: { key: "a" }, return: { ok: true, output: "FAIL" } }],
            checks: [passCheck()],
            expect: { verdict: "VIOLATION", failedChecks: ["verdict-is-pass"] },
            teeth: teethFor("workflow-closeout/carrier--failing"),
          }),
        ],
        {
          meta: {
            family: "workflow-closeout",
            carrier: "carrier",
            title: "Two cases",
            source: { kind: "incident", issues: ["pi-workflow-simulator#53"] },
            reviewRef: { issue: "pi-workflow-simulator#53", comment: 9542 },
          },
        },
      ),
    );
    const built = buildCatalogIndex({ packageRoot: fixture.packageRoot, catalogRoot: fixture.catalogRoot });
    assert.equal(built.ok, true, JSON.stringify(built));
    if (!built.ok) return;
    fixture.writeIndex(built.index.scenarios);

    const passing = await run(fixture, ["run", "--catalog-id", "workflow-closeout/carrier--passing", "--cwd", fixture.base.cwd]);
    assert.equal(passing.exitCode, 0, passing.outcome.message);
    assert.equal(passing.outcome.verdict, "PASS");
    assert.equal(passing.outcome.scenarioIdentity?.reference, "workflow-closeout/carrier--passing");
    assert.equal(passing.outcome.scenarioIdentity?.sourceKind, "catalog");

    const failing = await run(fixture, ["run", "--catalog-id", "workflow-closeout/carrier--failing", "--cwd", fixture.base.cwd]);
    assert.equal(failing.exitCode, 0, failing.outcome.message);
    assert.equal(failing.outcome.verdict, "VIOLATION");
    assert.deepEqual(failing.outcome.failedChecks, ["verdict-is-pass"]);
    assert.equal(failing.outcome.scenarioIdentity?.reference, "workflow-closeout/carrier--failing");

    // The reference already names a case; a second selection is a wrong call, not a
    // silent override (contract #43 section 2).
    const double = await run(fixture, ["run", "--catalog-id", "workflow-closeout/carrier--passing", "--case", "failing", "--cwd", fixture.base.cwd]);
    assert.equal(double.exitCode, 2);
    assert.equal(double.outcome.outcomeCategory, "usage-error");
    assert.match(double.outcome.message, /duplicate-case-selection/u);
    assert.equal(double.outcome.artifacts, null);
    assert.equal(double.outcome.calls, 0);

    // A pack addressed without a case cannot pick one for the caller.
    const missing = await run(fixture, ["run", "--catalog-id", "workflow-closeout/carrier", "--cwd", fixture.base.cwd]);
    assert.equal(missing.exitCode, 2);
    assert.match(missing.outcome.message, /case-required/u);
  } finally {
    fixture.dispose();
  }
});
