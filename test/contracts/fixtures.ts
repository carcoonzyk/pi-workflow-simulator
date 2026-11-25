import type { PreflightResult } from "../../src/contracts/preflight.ts";
import type { ReportV1 } from "../../src/contracts/report.ts";

/**
 * Shared contract fixtures for A0 guard tests.
 *
 * Kept out of `*.test.ts` files so the node test runner never registers these
 * builders as tests when several suites import them.
 */
export const TARGET_DIGEST = "a".repeat(64);
export const COMMIT = "d85cc77024c745df19a84ed5b676ae2327331091";
export const FAILED_CHECK = "retry-carries-current-worker-output";

/** Minimal complete preflight: every field the contract requires is present. */
export function validPreflight(): PreflightResult {
  return {
    status: "ok",
    cwd: "/mnt/tmp/pi-workflow-simulator-work",
    agentScope: "both",
    agentsDigest: TARGET_DIGEST,
    agents: [{ name: "worker", source: "project", path: "/mnt/tmp/agents/worker.md" }],
    spawnBudget: { limit: 8, required: 2 },
    validation: { ok: true, errors: [], warnings: [] },
    args: {},
    target: { path: "/mnt/tmp/target.defect.js", sha256: TARGET_DIGEST },
    scenario: { path: "/mnt/tmp/scenario.ts", contractVersion: 1 },
    compatibilitySource: { project: "pi-subagents", version: "0.82.0", commit: COMMIT, license: "MIT" },
    errors: [],
  };
}

/** Precise-reproduction report: VIOLATION with exactly one named failed check. */
export function validReport(): ReportV1 {
  return {
    reportSchemaVersion: 1,
    scenario: { path: "/mnt/tmp/scenario.ts", contractVersion: 1 },
    target: { path: "/mnt/tmp/target.defect.js", sha256: TARGET_DIGEST },
    runtime: {
      name: "pi-workflow-simulator",
      version: "0.1.0",
      compatibilitySource: { project: "pi-subagents", version: "0.82.0", commit: COMMIT, license: "MIT" },
    },
    preflight: validPreflight(),
    calls: [
      {
        callId: "call-1",
        key: "104-w1",
        occurrence: 1,
        params: { agent: "worker", task: "do the thing" },
        openedAt: 1,
        settledAt: 2,
        outcome: "fulfilled",
        result: { ok: true, output: "FIRST_WORKER" },
        reused: false,
      },
      {
        callId: "call-2",
        key: "104-r2",
        occurrence: 1,
        params: { agent: "reviewer", task: "review" },
        openedAt: 3,
        settledAt: null,
        outcome: "pending",
        reused: false,
      },
    ],
    controls: [{ index: 0, kind: "resolve", targets: ["104-w1@1"], at: 2 }],
    checks: [
      { name: "public-result", status: "passed" },
      { name: FAILED_CHECK, status: "failed", message: "task does not carry the current worker output" },
    ],
    execution: { outcome: "completed", failureKind: null, partial: true },
    verdict: "VIOLATION",
    expectation: { matched: true, expectedVerdict: "VIOLATION", failedChecks: [FAILED_CHECK] },
    artifacts: {
      reportPath: "/mnt/tmp/.pi/artifacts/runs/scenario/target/run/report.json",
      tracePath: "/mnt/tmp/.pi/artifacts/runs/scenario/target/run/trace.jsonl",
      summaryPath: "/mnt/tmp/.pi/artifacts/runs/scenario/target/run/summary.md",
    },
  };
}
