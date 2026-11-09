import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ReportWriteError, buildReportV1, renderSummary, reportLayout, writeReportArtifacts } from "../../src/report/index.ts";
import { validateReportV1 } from "../../src/contracts/report.ts";
import type { SimulationTraceEvent } from "../../src/kernel/trace.ts";
import { TARGET_DIGEST, artifactsUnder, callProjection, rawCall, reportInput } from "./fixtures.ts";

/**
 * Report writing and read-back (pi-workflow-simulator#20 item 1).
 *
 * The point of the read-back is that the returned paths are proven, not assumed:
 * every case here either shows the three files on disk and re-parsed, or shows a
 * named failure stage that the caller turns into exit code 4.
 */
const TMP_BASE = "/mnt/tmp";
const EVENTS: readonly SimulationTraceEvent[] = [
  { seq: 1, kind: "call.opened", callId: "call-1", key: "104-w1", occurrence: 1, params: { task: "x" } },
  { seq: 2, kind: "call.settled", callId: "call-1", key: "104-w1", occurrence: 1, outcome: "fulfilled" },
];

interface Case {
  readonly root: string;
  readonly layout: ReturnType<typeof reportLayout>;
  dispose(): void;
}

function makeCase(runId = "run-1"): Case {
  const root = mkdtempSync(join(TMP_BASE, "pws-write-"));
  const layout = reportLayout({ root: join(root, "artifacts", "runs"), scenarioPath: "/mnt/tmp/pws-write/demo.ts", targetDigest: TARGET_DIGEST, runId });
  return { root, layout, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

function writeInto(
  fixture: Case,
  overrides: { readonly artifacts?: ReturnType<typeof artifactsUnder>; readonly events?: readonly SimulationTraceEvent[] } = {},
): ReturnType<typeof writeReportArtifacts> {
  const artifacts = overrides.artifacts ?? artifactsUnder(fixture.layout.dir);
  const report = buildReportV1(
    reportInput({
      artifacts,
      calls: [callProjection()],
      rawCalls: [rawCall()],
      checks: [{ name: "public-result", status: "passed" }],
    }),
  );
  return writeReportArtifacts({
    layout: fixture.layout,
    report,
    events: overrides.events ?? EVENTS,
    summary: renderSummary({ layout: fixture.layout, report, faults: [] }),
  });
}

test("the three artifacts are written, read back and stat-verified", () => {
  const fixture = makeCase();
  try {
    const paths = writeInto(fixture);
    assert.deepEqual(paths, {
      reportPath: fixture.layout.reportPath,
      tracePath: fixture.layout.tracePath,
      summaryPath: fixture.layout.summaryPath,
    });
    for (const path of [paths.reportPath, paths.tracePath, paths.summaryPath]) {
      assert.equal(statSync(path).isFile(), true, `${path} must be a real file`);
      assert.ok(statSync(path).size > 0, `${path} must not be empty`);
    }
    assert.deepEqual(validateReportV1(JSON.parse(readFileSync(paths.reportPath, "utf8"))).problems, []);
    const traceLines = readFileSync(paths.tracePath, "utf8").split("\n").filter((line) => line !== "");
    assert.deepEqual(traceLines.map((line) => JSON.parse(line).seq), [1, 2], "one event per line, seq in kernel order");
    assert.match(readFileSync(paths.summaryPath, "utf8"), /^# Simulation summary/u);
  } finally {
    fixture.dispose();
  }
});

test("an empty event stream still produces the trace file", () => {
  const fixture = makeCase();
  try {
    const paths = writeInto(fixture, { events: [] });
    assert.equal(existsSync(paths.tracePath), true);
    assert.equal(statSync(paths.tracePath).size, 0, "no launch happened, so there is no event to invent");
  } finally {
    fixture.dispose();
  }
});

test("an existing artifact is never overwritten", () => {
  const fixture = makeCase();
  try {
    mkdirSync(fixture.layout.dir, { recursive: true });
    writeFileSync(fixture.layout.reportPath, "{}\n");
    assert.throws(
      () => writeInto(fixture),
      (error: unknown) => {
        assert.ok(error instanceof ReportWriteError);
        assert.equal(error.stage, "check");
        return true;
      },
    );
  } finally {
    fixture.dispose();
  }
});

test("a run directory that cannot be created is a named mkdir failure", () => {
  const root = mkdtempSync(join(TMP_BASE, "pws-write-blocked-"));
  try {
    const blocked = join(root, "not-a-directory");
    writeFileSync(blocked, "file\n");
    const layout = reportLayout({ root: blocked, scenarioPath: "/mnt/tmp/pws-write/demo.ts", targetDigest: TARGET_DIGEST, runId: "run-1" });
    assert.throws(
      () => writeInto({ root, layout, dispose: () => undefined }),
      (error: unknown) => {
        assert.ok(error instanceof ReportWriteError);
        assert.equal(error.stage, "mkdir");
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a report that names different paths than it wrote is caught by the read-back", () => {
  const fixture = makeCase();
  try {
    // The report is valid on its own (absolute paths), but it points somewhere this
    // run did not write. That is exactly the "path to a file that does not exist"
    // defect the read-back exists to refuse.
    assert.throws(
      () => writeInto(fixture, { artifacts: artifactsUnder("/mnt/tmp/pws-write-elsewhere") }),
      (error: unknown) => {
        assert.ok(error instanceof ReportWriteError);
        assert.equal(error.stage, "readback");
        assert.ok(error.problems.some((problem) => problem.includes("records")));
        return true;
      },
    );
  } finally {
    fixture.dispose();
  }
});
