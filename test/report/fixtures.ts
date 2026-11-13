/**
 * Report fixtures (lane B2, pi-workflow-simulator#20).
 *
 * The builders are plain functions, not `*.test.ts`, so importing them never
 * registers a test. `validPreflight()` comes from A0's contract fixtures: the
 * report must satisfy the contract those tests pin, not a second definition.
 */
import type { ReportArtifacts } from "../../src/contracts/report.ts";
import type { CallProjection, CheckRecord } from "../../src/contracts/scenario.ts";
import type { TraceRawCallRecord } from "../../src/kernel/trace.ts";
import type { ReportInput } from "../../src/report/build.ts";
import { validPreflight } from "../contracts/fixtures.ts";

export const TARGET_DIGEST = "b".repeat(64);
export const SCENARIO_PATH = "/mnt/tmp/pws-report/demo-scenario.ts";

export function artifactsUnder(dir: string): ReportArtifacts {
  return {
    reportPath: `${dir}/report.json`,
    tracePath: `${dir}/trace.jsonl`,
    summaryPath: `${dir}/summary.md`,
  };
}

export const DEFAULT_ARTIFACTS = artifactsUnder("/mnt/tmp/pws-report/artifacts/runs/demo/digest/run-1");

export function checkRecord(name: string, status: CheckRecord["status"], message?: string): CheckRecord {
  return { name, status, ...(message === undefined ? {} : { message }) };
}

export function callProjection(overrides: Partial<CallProjection> = {}): CallProjection {
  return {
    callId: "call-1",
    key: "104-w1",
    occurrence: 1,
    params: { agent: "worker", task: "do the thing" },
    openedAt: 1,
    settledAt: 2,
    outcome: "fulfilled",
    result: { ok: true, output: "WORKER_DELIVERY" },
    ...overrides,
  };
}

export function rawCall(overrides: Partial<TraceRawCallRecord> = {}): TraceRawCallRecord {
  return { callId: "raw-1", key: "104-w1", reused: false, launchCallId: "call-1", occurrence: 1, ...overrides };
}

/** A complete, contract-valid report input; every field can be replaced per case. */
export function reportInput(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    scenario: { path: SCENARIO_PATH, contractVersion: 1 },
    target: { path: "/mnt/tmp/pws-report/demo-target.js", sha256: TARGET_DIGEST },
    preflight: validPreflight(),
    calls: [callProjection()],
    rawCalls: [rawCall()],
    controls: [{ index: 0, kind: "resolve", targets: ["104-w1@1"], at: 2 }],
    checks: [checkRecord("public-result", "passed")],
    execution: { outcome: "completed", failureKind: null, partial: false },
    verdict: "PASS",
    expectation: { matched: true, expectedVerdict: "PASS", failedChecks: [] },
    artifacts: DEFAULT_ARTIFACTS,
    ...overrides,
  };
}
