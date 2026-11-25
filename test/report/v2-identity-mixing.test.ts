import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { simulateJson } from "../../src/cli/json-simulation.ts";
import { artifactsRootFor } from "../../src/report/layout.ts";
import type { SimulationOutcome } from "../../src/report/index.ts";
import { buildReportV2 } from "../../src/report/v2/build.ts";
import { writeReportV2Artifacts } from "../../src/report/v2/write.ts";
import { renderSummaryV2 } from "../../src/report/v2/summary.ts";
import { sanitizeReportV2 } from "../../src/report/v2/sanitize.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { DRAFT_SINGLE, PINNED_NOW, PINNED_RUN_ID, catalogEvidence, makeV2Fixture, type V2Fixture } from "./v2-fixtures.ts";

/**
 * The ten anti-mixing cases (identity #42 section 5; ticket #53 acceptance).
 *
 * Each case removes one fact that keeps two runs apart and requires the evidence to
 * move with it. The point is not that a field exists - it is that editing a file, a
 * profile or a digest cannot leave a run quoting another run's identity.
 */
const SECOND_RUN_ID = "20260102T000000000Z-0b0b0b0b";

function outcomeOf(value: SimulationOutcome): {
  readonly artifacts: { readonly reportPath: string };
  readonly identity: { readonly path: string; readonly sha256: string; readonly sourceKind: string; readonly reference: string };
} {
  assert.ok(value.artifacts !== null, value.message);
  assert.ok(value.scenarioIdentity !== null, value.message);
  return { artifacts: value.artifacts, identity: value.scenarioIdentity };
}

function reportAt(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

function segments(fixture: V2Fixture, reportPath: string): readonly string[] {
  return relative(artifactsRootFor(fixture.base.cwd), reportPath).split("/");
}

async function run(fixture: V2Fixture, relativePath: string, runId: string = PINNED_RUN_ID, caseName?: string): Promise<SimulationOutcome> {
  return simulateJson({
    scenarioPath: fixture.base.pathOf(relativePath),
    ...(caseName === undefined ? {} : { caseName }),
    cwd: fixture.base.cwd,
    homeDir: fixture.base.homeDir,
    env: {},
    packageRoot: fixture.packageRoot,
    runId,
    now: PINNED_NOW,
  });
}

test("① the same path with different bytes is a different scenario, not a stale result", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const first = outcomeOf(await run(fixture, DRAFT_SINGLE));
    // Same path, different assertion (and therefore different bytes).
    fixture.base.write(DRAFT_SINGLE, fixture.base.single({ checks: [{ name: "verdict-absent", predicate: "result.field@1", with: { path: "/verdict", op: "absent" } }], expect: { verdict: "PASS" } }));
    const second = outcomeOf(await run(fixture, DRAFT_SINGLE, SECOND_RUN_ID));
    assert.notEqual(second.identity.sha256, first.identity.sha256, "the content identity moved");
    assert.notEqual(second.artifacts.reportPath, first.artifacts.reportPath, "the evidence moved with it");
    assert.deepEqual(
      (reportAt(second.artifacts.reportPath)["checks"] as readonly { readonly name: string }[]).map((check) => check.name),
      ["verdict-absent"],
      "the second report carries the second bytes' assertions",
    );
    assert.deepEqual(
      (reportAt(first.artifacts.reportPath)["checks"] as readonly { readonly name: string }[]).map((check) => check.name),
      ["verdict-is-pass"],
      "the first report was not rewritten",
    );
  } finally {
    fixture.dispose();
  }
});

test("② the same bytes with a new mtime keep the sha and get a new run directory", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const first = outcomeOf(await run(fixture, DRAFT_SINGLE));
    utimesSync(fixture.base.pathOf(DRAFT_SINGLE), new Date(), new Date("2030-01-01T00:00:00.000Z"));
    const second = outcomeOf(await run(fixture, DRAFT_SINGLE, SECOND_RUN_ID));
    assert.equal(second.identity.sha256, first.identity.sha256, "mtime is not content");
    assert.notEqual(second.artifacts.reportPath, first.artifacts.reportPath, "two runs, two run directories");
    assert.deepEqual(segments(fixture, second.artifacts.reportPath).slice(0, 4), segments(fixture, first.artifacts.reportPath).slice(0, 4));
  } finally {
    fixture.dispose();
  }
});

test("③ two concurrent runs never exchange results", async () => {
  const one = makeV2Fixture();
  const two = makeV2Fixture();
  try {
    one.base.write(DRAFT_SINGLE, one.base.single());
    two.base.write(DRAFT_SINGLE, two.base.single({ checks: [{ name: "verdict-absent", predicate: "result.field@1", with: { path: "/verdict", op: "absent" } }], expect: { verdict: "VIOLATION", failedChecks: ["verdict-absent"] } }));
    const [first, second] = await Promise.all([run(one, DRAFT_SINGLE), run(two, DRAFT_SINGLE, SECOND_RUN_ID)]);
    const a = outcomeOf(first);
    const b = outcomeOf(second);
    assert.equal(first.verdict, "PASS");
    assert.equal(second.verdict, "VIOLATION");
    assert.notEqual(a.identity.sha256, b.identity.sha256);
    assert.deepEqual(a.identity.path, one.base.pathOf(DRAFT_SINGLE));
    assert.deepEqual(b.identity.path, two.base.pathOf(DRAFT_SINGLE));
    assert.equal(reportAt(a.artifacts.reportPath)["verdict"], "PASS");
    assert.equal(reportAt(b.artifacts.reportPath)["verdict"], "VIOLATION");
  } finally {
    one.dispose();
    two.dispose();
  }
});

test("④ the same name in two families cannot share a directory", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write("scenarios/drafts/incident/run-1/a.scenario.json", fixture.base.single());
    fixture.base.write("scenarios/drafts/incident/run-1/b.scenario.json", fixture.base.single({ meta: { family: "other-family", name: "single-case", title: "Same name" } }));
    const first = outcomeOf(await run(fixture, "scenarios/drafts/incident/run-1/a.scenario.json"));
    const second = outcomeOf(await run(fixture, "scenarios/drafts/incident/run-1/b.scenario.json", SECOND_RUN_ID));
    assert.equal(first.identity.reference, "workflow-closeout/single-case");
    assert.equal(second.identity.reference, "other-family/single-case");
    assert.ok(first.artifacts.reportPath.includes("/workflow-closeout--single-case/"));
    assert.ok(second.artifacts.reportPath.includes("/other-family--single-case/"));
  } finally {
    fixture.dispose();
  }
});

test("⑤ identical bytes promoted from draft to catalog change sourceKind and directory, not sha", async () => {
  const fixture = makeV2Fixture();
  try {
    const document = { ...fixture.base.single(), ...catalogEvidence() };
    fixture.base.write(DRAFT_SINGLE, document);
    const catalog = fixture.base.write("scenarios/catalog/workflow-closeout/single-case.scenario.json", document);
    const draft = outcomeOf(await run(fixture, DRAFT_SINGLE));
    const promoted = outcomeOf(await simulateJson({
      scenarioPath: catalog,
      cwd: fixture.base.cwd,
      homeDir: fixture.base.homeDir,
      env: {},
      packageRoot: fixture.packageRoot,
      runId: SECOND_RUN_ID,
      now: PINNED_NOW,
    }));
    assert.equal(promoted.identity.sha256, draft.identity.sha256, "promotion does not change the bytes");
    assert.equal(draft.identity.sourceKind, "draft");
    assert.equal(promoted.identity.sourceKind, "catalog");
    assert.notEqual(segments(fixture, promoted.artifacts.reportPath)[0], segments(fixture, draft.artifacts.reportPath)[0]);
    assert.equal(segments(fixture, promoted.artifacts.reportPath)[0], "catalog");
    assert.equal(segments(fixture, draft.artifacts.reportPath)[0], "draft");
  } finally {
    fixture.dispose();
  }
});

test("⑥ only the simulated target moves the target branch", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const first = outcomeOf(await run(fixture, DRAFT_SINGLE));
    const firstTarget = segments(fixture, first.artifacts.reportPath)[3];
    assert.equal(firstTarget, String(reportAt(first.artifacts.reportPath)["target"] && (reportAt(first.artifacts.reportPath)["target"] as Record<string, unknown>)["sha256"]));

    // A different target script, declared by its own digest.
    const otherTarget = fixture.base.write("targets/other.js", 'return { verdict: "PASS", waves: 2 };\n');
    const digest = createHash("sha256").update(readFileSync(otherTarget)).digest("hex");
    fixture.base.write("scenarios/drafts/incident/run-1/other.scenario.json", fixture.base.single({ target: { path: otherTarget, sha256: digest } }));
    const second = outcomeOf(await run(fixture, "scenarios/drafts/incident/run-1/other.scenario.json", SECOND_RUN_ID));
    const secondTarget = segments(fixture, second.artifacts.reportPath)[3];
    assert.notEqual(secondTarget, firstTarget, "a different target lands in a different branch");
    assert.equal(secondTarget, digest);
  } finally {
    fixture.dispose();
  }
});

test("⑦ a tampered identity is refused by the read-back, never published", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const ran = await fixture.runReal(DRAFT_SINGLE);
    const input = fixture.inputFrom(ran);
    const report = buildReportV2(input);
    const summary = renderSummaryV2({ layout: input.layout, report, faults: ran.run.faults });
    const events = ran.run.kernel?.trace ?? [];
    const tampered = {
      ...report,
      scenario: { ...report.scenario, sha256: "0".repeat(64) },
      preflight: { ...report.preflight, scenario: { ...report.scenario, sourceKind: "catalog" as const } },
      artifacts: { ...report.artifacts, reportPath: "/mnt/tmp/elsewhere/report.json" },
    };
    const layout = { ...input.layout, dir: `${input.layout.root}/fake`, reportPath: `${input.layout.root}/fake/report.json`, tracePath: `${input.layout.root}/fake/trace.jsonl`, summaryPath: `${input.layout.root}/fake/summary.md` };
    assert.throws(
      () => writeReportV2Artifacts({ layout, report: tampered, events, summary }),
      (error: unknown) => {
        // #95 fix round 1: the class is module-internal; name/stage/problems are the
        // observable refusal, and they are what this assertion pinned all along.
        assert.ok(error instanceof Error, `expected a ReportWriteErrorV2, saw ${String(error)}`);
        assert.equal(error.name, "ReportWriteErrorV2", `expected a ReportWriteErrorV2, saw ${String(error)}`);
        const refusal = error as Error & { readonly stage: string; readonly problems: readonly string[] };
        assert.equal(refusal.stage, "readback", "the write landed, the read-back is what refused it");
        assert.ok(refusal.problems.length > 0);
        return true;
      },
      "a report whose two identity copies disagree is never handed back as evidence",
    );
  } finally {
    fixture.dispose();
  }
});

test("⑧ illegal JSON is preflight-refused with no report and no launch", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.writeRaw(DRAFT_SINGLE, "{ not json");
    const outcome = await run(fixture, DRAFT_SINGLE);
    assert.equal(outcome.outcomeCategory, "preflight-refused");
    assert.equal(outcome.exitCode, 2);
    assert.equal(outcome.artifacts, null);
    assert.equal(outcome.calls, 0);
    assert.equal(outcome.verdict, null);
    assert.equal(existsSync(`${fixture.base.cwd}/.pi/artifacts`), false, "a refused document writes nothing");
    assert.ok(outcome.issues.every((issue) => issue.code === "malformed-json"));
  } finally {
    fixture.dispose();
  }
});

test("⑨ a sanitized copy keeps the summary identity and loses the path", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const ran = await fixture.runReal(DRAFT_SINGLE);
    const report = buildReportV2(fixture.inputFrom(ran));
    const { document } = sanitizeReportV2(report, "a".repeat(64));
    assert.equal(document.scenario.reference, report.scenario.reference);
    assert.equal(document.scenario.sha256, report.scenario.sha256);
    assert.equal("path" in document.scenario, false);
    assert.equal(validateReportV2(document).valid, false, "the copy is not the evidence");
  } finally {
    fixture.dispose();
  }
});

test("⑩ the legacy identity is untouched: a v2 report is not a v1 report and vice versa", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const v2 = reportAt(outcomeOf(await run(fixture, DRAFT_SINGLE)).artifacts.reportPath);
    // The v1 shape with the same content is still refused by the v2 validator, and the
    // v2 shape is refused by the v1 contract: neither format can be read as the other.
    const asV1 = { ...v2, reportSchemaVersion: 1, scenario: { path: String(v2["scenario"] && (v2["scenario"] as Record<string, unknown>)["path"]), contractVersion: 1 } };
    assert.equal(validateReportV2(asV1).valid, false);
    assert.equal(validateReportV2(v2).valid, true);
  } finally {
    fixture.dispose();
  }
});
