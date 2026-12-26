import test from "node:test";
import assert from "node:assert/strict";
import { validateReportV1 } from "../../src/contracts/report.ts";
import { FAILED_CHECK, validPreflight, validReport } from "./fixtures.ts";

test("accepts a precise reproduction report", () => {
  const result = validateReportV1(validReport());
  assert.deepEqual(result.problems, []);
  assert.equal(result.valid, true);
});

test("accepts a PASS report only when every check passed and preflight is ok", () => {
  const report = {
    ...validReport(),
    checks: [{ name: "public-result", status: "passed" }],
    verdict: "PASS",
    expectation: { matched: true, expectedVerdict: "PASS", failedChecks: [] },
    execution: { outcome: "completed", failureKind: null, partial: false },
  };
  const result = validateReportV1(report);
  assert.deepEqual(result.problems, []);
});

test("rejects a fifth verdict value", () => {
  for (const verdict of ["EXPECTED_VIOLATION", "SKIPPED", "FAIL", ""]) {
    const result = validateReportV1({ ...validReport(), verdict });
    assert.equal(result.valid, false, `verdict ${JSON.stringify(verdict)} must be rejected`);
    assert.ok(result.problems.some((problem) => problem.path === "verdict"));
  }
});

test("rejects an expectation written into the verdict field", () => {
  const result = validateReportV1({
    ...validReport(),
    verdict: { expectedVerdict: "VIOLATION", matched: true },
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "verdict" && problem.message.includes("expectation")));
});

test("rejects expectation.matched true when the verdict differs", () => {
  const result = validateReportV1({
    ...validReport(),
    verdict: "PASS",
    checks: [{ name: "public-result", status: "passed" }],
    expectation: { matched: true, expectedVerdict: "VIOLATION", failedChecks: [] },
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "expectation.matched"));
});

test("rejects expectation.matched true when the failed-check set is rewritten", () => {
  const result = validateReportV1({
    ...validReport(),
    expectation: { matched: true, expectedVerdict: "VIOLATION", failedChecks: ["some-other-check"] },
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "expectation.failedChecks"));
});

test("rejects PASS built on a failed preflight", () => {
  const result = validateReportV1({
    ...validReport(),
    preflight: { ...validPreflight(), status: "failed", errors: [{ kind: "source", message: "commit not locked" }] },
    checks: [{ name: "public-result", status: "passed" }],
    verdict: "PASS",
    expectation: { matched: true, expectedVerdict: "PASS", failedChecks: [] },
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "verdict" && problem.message.includes("ok preflight")));
});

test("rejects PASS while a check failed", () => {
  const result = validateReportV1({
    ...validReport(),
    verdict: "PASS",
    expectation: { matched: true, expectedVerdict: "PASS", failedChecks: [] },
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "verdict" && problem.message.includes("every check")));
});

test("a check error forces SIMULATION_ERROR", () => {
  const errored = {
    ...validReport(),
    checks: [
      { name: "public-result", status: "passed" },
      { name: FAILED_CHECK, status: "error", message: "assertion threw" },
    ],
  };
  const asViolation = validateReportV1(errored);
  assert.equal(asViolation.valid, false);
  assert.ok(asViolation.problems.some((problem) => problem.message.includes("SIMULATION_ERROR")));

  const asSimulationError = validateReportV1({
    ...errored,
    verdict: "SIMULATION_ERROR",
    expectation: { matched: false, expectedVerdict: "VIOLATION", failedChecks: [FAILED_CHECK] },
  });
  assert.deepEqual(asSimulationError.problems, []);
});

test("an unsupported execution cannot be PASS or VIOLATION", () => {
  const result = validateReportV1({
    ...validReport(),
    execution: { outcome: "unsupported", failureKind: "capability", partial: false },
    verdict: "PASS",
    checks: [{ name: "public-result", status: "passed" }],
    expectation: { matched: true, expectedVerdict: "PASS", failedChecks: [] },
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "verdict" && problem.message.includes("unsupported")));
});

test("rejects malformed call records", () => {
  const settledWhilePending = validateReportV1({
    ...validReport(),
    calls: [{ ...validReport().calls[0]!, settledAt: null }],
  });
  assert.equal(settledWhilePending.valid, false);
  assert.ok(settledWhilePending.problems.some((problem) => problem.path.endsWith(".settledAt")));

  const reversed = validateReportV1({
    ...validReport(),
    calls: [{ ...validReport().calls[0]!, openedAt: 5, settledAt: 4 }],
  });
  assert.equal(reversed.valid, false);
  assert.ok(reversed.problems.some((problem) => problem.path.endsWith(".settledAt")));
});

test("rejects duplicate check names", () => {
  const result = validateReportV1({
    ...validReport(),
    checks: [
      { name: "public-result", status: "passed" },
      { name: "public-result", status: "failed" },
    ],
    expectation: { matched: false, expectedVerdict: "VIOLATION", failedChecks: ["public-result"] },
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.message === "duplicate check name"));
});

test("rejects missing artifacts and unlocked runtime source", () => {
  const result = validateReportV1({
    ...validReport(),
    runtime: { ...validReport().runtime, compatibilitySource: { project: "pi-subagents", version: "0.82.0", commit: "v0.82.0", license: "MIT" } },
    artifacts: { reportPath: "report.json", tracePath: "", summaryPath: "" },
  });
  assert.equal(result.valid, false);
  assert.deepEqual(
    result.problems.map((problem) => problem.path).sort(),
    ["artifacts.reportPath", "artifacts.summaryPath", "artifacts.tracePath", "runtime.compatibilitySource.commit"].sort(),
  );
});
