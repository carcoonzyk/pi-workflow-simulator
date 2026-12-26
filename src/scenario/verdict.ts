import type { CheckRecord, ReproductionExpectation } from "../contracts/scenario.ts";
import type { ExecutionOutcome, SimulationVerdict } from "../contracts/verdict.ts";
import type { ScenarioExpectation, ScenarioFault } from "./types.ts";

export interface VerdictInput {
  readonly faults: readonly ScenarioFault[];
  readonly kernelOutcome: ExecutionOutcome;
  readonly unsupportedCount: number;
  readonly checks: readonly CheckRecord[];
}

/**
 * Verdict composition (design #6 section 2, pi-workflow-simulator#21 item 3).
 *
 * Precedence is fixed: SIMULATION_ERROR > UNSUPPORTED > VIOLATION > PASS. A
 * runner fault outranks everything because the evidence it would judge is not
 * trustworthy; an unmodelled capability outranks a violated check because the
 * scenario could not have observed the whole run. A target rejection or timeout
 * never appears here at all - those are execution facts, and only the checks
 * decide whether they are a violation.
 */
export function composeVerdict(input: VerdictInput): SimulationVerdict {
  if (input.faults.length > 0) return "SIMULATION_ERROR";
  if (input.kernelOutcome === "simulation-error") return "SIMULATION_ERROR";
  if (input.checks.some((check) => check.status === "error")) return "SIMULATION_ERROR";
  if (input.unsupportedCount > 0) return "UNSUPPORTED";
  if (input.checks.some((check) => check.status === "failed")) return "VIOLATION";
  return "PASS";
}

/**
 * Reproduction comparison, computed after the verdict and never merged into it
 * (design #3 section 2, #6 section 2).
 *
 * The failed set must match *exactly*: an extra failure means the defect under
 * reproduction is not the one the scenario claimed, so the reproduction is not a
 * reproduction even though both runs are VIOLATION.
 */
export function compareExpectation(
  verdict: SimulationVerdict,
  checks: readonly CheckRecord[],
  expect: ReproductionExpectation,
): ScenarioExpectation {
  const failedChecks = checks
    .filter((check) => check.status === "failed")
    .map((check) => check.name)
    .sort();
  const expected = [...(expect.failedChecks ?? [])].sort();
  const matched =
    verdict === expect.verdict &&
    failedChecks.length === expected.length &&
    failedChecks.every((name, index) => name === expected[index]);
  return { matched, expectedVerdict: expect.verdict, failedChecks };
}
