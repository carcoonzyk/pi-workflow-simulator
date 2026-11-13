import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReportV1 } from "../../src/report/index.ts";
import { RUNTIME_IDENTITY, ReportContractError } from "../../src/report/build.ts";
import { validateReportV1 } from "../../src/contracts/report.ts";
import { TARGET_DIGEST, artifactsUnder, callProjection, checkRecord, rawCall, reportInput } from "./fixtures.ts";

/**
 * `report.json` assembly (pi-workflow-simulator#20 item 1; design #7 section 3).
 *
 * The three identities (report schema, scenario contract, runtime compatibility
 * source) are separate fields, and the build refuses to emit a report the A0
 * validator would reject - a report a reader cannot trust is worse than no report.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const ARTIFACTS = artifactsUnder("/mnt/tmp/pws-build/artifacts/runs/demo/digest/run-1");

test("a built report satisfies ReportV1 and keeps the three identities apart", () => {
  const report = buildReportV1(reportInput());
  assert.deepEqual(validateReportV1(report).problems, []);
  assert.equal(report.reportSchemaVersion, 1);
  assert.equal(report.scenario.contractVersion, 1);
  assert.equal(report.runtime.name, "pi-workflow-simulator");
  assert.deepEqual(report.runtime.compatibilitySource, report.preflight.compatibilitySource, "the baseline is copied from the preflight, never re-declared");
  assert.equal(report.verdict, "PASS");
  assert.deepEqual(report.expectation, { matched: true, expectedVerdict: "PASS", failedChecks: [] });
});

test("the runtime version is the package version, not a second literal", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { readonly version?: unknown };
  assert.equal(RUNTIME_IDENTITY.name, "pi-workflow-simulator");
  assert.equal(RUNTIME_IDENTITY.version, pkg.version, "package.json stays the one source of the runtime identity");
});

test("reuse is derived from the raw-call ledger, and a launch that answered two calls says so", () => {
  const report = buildReportV1(
    reportInput({
      calls: [callProjection({ callId: "call-1" }), callProjection({ callId: "call-2", key: "104-r2", occurrence: 1, openedAt: 3, settledAt: 4 })],
      rawCalls: [
        rawCall({ callId: "raw-1", launchCallId: "call-1" }),
        rawCall({ callId: "raw-2", launchCallId: "call-1", reused: true, occurrence: 1 }),
        rawCall({ callId: "raw-3", key: "104-r2", launchCallId: "call-2", occurrence: 1 }),
      ],
    }),
  );
  assert.deepEqual(
    report.calls.map((call) => [call.callId, call.occurrence, call.reused]),
    [
      ["call-1", 1, true],
      ["call-2", 1, false],
    ],
    "reuse never advances the launch occurrence",
  );
});

test("a pending launch is recorded as pending, with no invented result", () => {
  const report = buildReportV1(
    reportInput({
      // The projection still carries the old default result on purpose: the build
      // must drop it, so "pending" can never read as "answered".
      calls: [callProjection({ callId: "call-9", key: "104-r2", openedAt: 5, settledAt: null, outcome: "pending" })],
      rawCalls: [rawCall({ callId: "raw-9", key: "104-r2", launchCallId: "call-9" })],
      checks: [],
      execution: { outcome: "simulation-error", failureKind: "timeout", partial: false },
      verdict: "SIMULATION_ERROR",
      expectation: { matched: false, expectedVerdict: "PASS", failedChecks: [] },
    }),
  );
  const [pending] = report.calls;
  assert.ok(pending);
  assert.equal(pending.outcome, "pending");
  assert.equal(pending.settledAt, null);
  assert.equal("result" in pending, false, "a pending launch has no result to report");
  assert.deepEqual(validateReportV1(report).problems, []);
});

test("an unsupported execution cannot be assembled into PASS or VIOLATION", () => {
  assert.throws(
    () =>
      buildReportV1(
        reportInput({
          execution: { outcome: "unsupported", failureKind: "capability", partial: false },
          verdict: "PASS",
        }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof ReportContractError);
      assert.ok(error.problems.some((problem) => problem.includes("unsupported")));
      return true;
    },
  );
});

test("a report whose paths are not absolute is refused before it reaches disk", () => {
  assert.throws(
    () => buildReportV1(reportInput({ artifacts: { reportPath: "report.json", tracePath: "trace.jsonl", summaryPath: "summary.md" } })),
    ReportContractError,
  );
  assert.throws(
    () => buildReportV1(reportInput({ checks: [checkRecord("x", "failed")], verdict: "PASS", expectation: { matched: false, expectedVerdict: "PASS", failedChecks: [] } })),
    ReportContractError,
    "a PASS on top of a failed check is exactly the false green the contract refuses",
  );
  assert.equal(TARGET_DIGEST.length, 64);
  assert.equal(ARTIFACTS.tracePath.endsWith("trace.jsonl"), true);
});
