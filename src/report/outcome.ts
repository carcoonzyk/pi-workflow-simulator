/**
 * Exit codes and the structured outcome category (lane B2, pi-workflow-simulator#20
 * item 2; design #7 section 4).
 *
 * The exit code is the CLI's contract and the category is the same fact for a
 * programmatic caller, so a Codemode script never has to parse an exit code or a
 * sentence. The mapping is one table, pinned by a test.
 *
 * Precedence comes from design #6 section 2 and is *not* re-derived here: the
 * verdict already folded SIMULATION_ERROR > UNSUPPORTED > VIOLATION > PASS, so
 * this module only maps a finished verdict onto a code. Two consequences worth
 * naming:
 *
 * - `UNSUPPORTED` stays exit 3 even when a scenario expected it: the run produced
 *   no behavioural judgement, and `expectationMatched` is reported next to the
 *   code instead of being overwritten by it;
 * - a report that cannot be written is exit 4 even when the verdict was PASS. A
 *   verdict without its artifacts is not evidence, and design #7 section 4 puts
 *   the report failure in the same bucket as SIMULATION_ERROR on purpose.
 */
import type { ReportArtifacts } from "../contracts/report.ts";
import type { SimulationVerdict } from "../contracts/verdict.ts";

export const SIMULATION_OUTCOME_CATEGORIES = [
  "expectation-matched",
  "expectation-unmatched",
  "usage-error",
  "preflight-refused",
  "unsupported",
  "simulation-error",
  "report-failed",
] as const;
export type SimulationOutcomeCategory = (typeof SIMULATION_OUTCOME_CATEGORIES)[number];

export type SimulationExitCode = 0 | 1 | 2 | 3 | 4;

const CATEGORY_EXIT_CODES: Readonly<Record<SimulationOutcomeCategory, SimulationExitCode>> = {
  "expectation-matched": 0,
  "expectation-unmatched": 1,
  "usage-error": 2,
  "preflight-refused": 2,
  unsupported: 3,
  "simulation-error": 4,
  "report-failed": 4,
};

export function exitCodeFor(category: SimulationOutcomeCategory): SimulationExitCode {
  return CATEGORY_EXIT_CODES[category];
}

/** Check tallies, counted once so both surfaces report the same numbers. */
export interface CheckTally {
  readonly passed: number;
  readonly failed: number;
  readonly error: number;
}

export interface SimulationOutcome {
  readonly outcomeCategory: SimulationOutcomeCategory;
  readonly exitCode: SimulationExitCode;
  /** Null when no simulation produced a verdict (usage error, refused preflight, report failure). */
  readonly verdict: SimulationVerdict | null;
  /** Null when no verdict was produced; the reproduction comparison is never invented. */
  readonly expectationMatched: boolean | null;
  readonly scenarioPath: string | null;
  readonly targetPath: string | null;
  /** Real, stat-verified artifact paths; null when nothing was written. */
  readonly artifacts: ReportArtifacts | null;
  readonly failedChecks: readonly string[];
  /** Runner fault codes (design #6 section 2); empty when the run had none. */
  readonly faultCodes: readonly string[];
  readonly checks: CheckTally;
  /** Number of observed actual launches, not raw `runs.run` calls. */
  readonly calls: number;
  /** One line a caller can show a human without parsing anything else. */
  readonly message: string;
}

/** `SIMULATION_ERROR` / `UNSUPPORTED` are verdict-level codes, not expectation matches. */
export function categoryForVerdict(verdict: SimulationVerdict, expectationMatched: boolean): SimulationOutcomeCategory {
  if (verdict === "SIMULATION_ERROR") return "simulation-error";
  if (verdict === "UNSUPPORTED") return "unsupported";
  return expectationMatched ? "expectation-matched" : "expectation-unmatched";
}

export function tallyChecks(checks: readonly { readonly status: string }[]): CheckTally {
  return {
    passed: checks.filter((check) => check.status === "passed").length,
    failed: checks.filter((check) => check.status === "failed").length,
    error: checks.filter((check) => check.status === "error").length,
  };
}

/** Human line: the verdict, why it happened, and what to open first. */
export function describeOutcome(outcome: SimulationOutcome): string {
  switch (outcome.outcomeCategory) {
    case "expectation-matched":
    case "expectation-unmatched": {
      const failed = outcome.failedChecks.length === 0 ? "none" : outcome.failedChecks.join(", ");
      return `${outcome.verdict ?? "?"} (${outcome.outcomeCategory}): failed checks ${failed}; report ${outcome.artifacts?.reportPath ?? "not written"}`;
    }
    case "unsupported":
      return `UNSUPPORTED (exit 3): the scenario needs an unmodelled capability; report ${outcome.artifacts?.reportPath ?? "not written"}`;
    case "simulation-error":
      return `SIMULATION_ERROR (exit 4): ${outcome.message}`;
    case "report-failed":
      return `report failure (exit 4): ${outcome.message}`;
    case "preflight-refused":
      return `preflight refused (exit 2): ${outcome.message}`;
    case "usage-error":
      return `usage error (exit 2): ${outcome.message}`;
  }
}
