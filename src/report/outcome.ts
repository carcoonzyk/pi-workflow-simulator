/**
 * Exit codes and the structured outcome category (lane B2, pi-workflow-simulator#20
 * item 2; design #7 section 4).
 *
 * The exit code is the CLI's contract and the category is the same fact for a
 * programmatic caller, so a Codemode script never has to parse an exit code or a
 * sentence. The mapping is one table and it is pinned by a test: every category's
 * code, every verdict x expectation combination, and the rejection of a value
 * outside the contract (test/report/outcome.test.ts).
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
import { SIMULATION_VERDICTS, type SimulationVerdict } from "../contracts/verdict.ts";
import type { ValidationIssue } from "../scenario/json/issues.ts";
import type { JsonScenarioIdentityV2 } from "../scenario/json/types.ts";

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

/**
 * The exit code of one category. A value outside the table is refused rather than
 * silently returned as `undefined`: a caller that reached here with a category the
 * contract does not have would otherwise get an exit code of `undefined` from the CLI.
 */
export function exitCodeFor(category: SimulationOutcomeCategory): SimulationExitCode {
  const code: SimulationExitCode | undefined = CATEGORY_EXIT_CODES[category];
  if (code === undefined) {
    throw new TypeError(`unknown outcome category ${JSON.stringify(category)}: the contract has ${SIMULATION_OUTCOME_CATEGORIES.join(", ")}`);
  }
  return code;
}

/**
 * The exit-code vocabulary, derived from the category table above.
 *
 * A hand-written `[0,1,2,3,4]` would be a second answer to "which codes exist", and a
 * code no category produces would be advertised by a schema forever
 * (pi-workflow-simulator#116, decision #113 Q3). Ordered, because it is published as a
 * JSON-Schema `enum` and the order is part of what a caller reads.
 */
export const SIMULATION_EXIT_CODES: readonly SimulationExitCode[] = [...new Set(SIMULATION_OUTCOME_CATEGORIES.map((category) => exitCodeFor(category)))].sort((left, right) => left - right);

/**
 * Codes that mean "no judgement a caller can act on" (design #7 section 4): 2 never ran
 * anything, 4 produced no trustworthy evidence. Everything else - including exit 1, a
 * VIOLATION the scenario predicted - is a successful tool call.
 */
const FAILING_EXIT_CODES = [2, 4] as const satisfies readonly SimulationExitCode[];

/**
 * `isError` for a tool result (docs/tool-contract.md section 3), derived from the exit
 * code and nothing else: a verdict is a judgement, never a tool failure.
 */
export function isFailingExitCode(code: SimulationExitCode): boolean {
  return FAILING_EXIT_CODES.some((failing) => failing === code);
}

/**
 * The categories a run with runner faults can land in - "故障类" (decision #113 Q2).
 *
 * Derived, not hand-picked: `composeVerdict` makes any runner fault a SIMULATION_ERROR
 * (`src/scenario/verdict.ts`), so a faulted run is `simulation-error`; `report-failed` is
 * the same run with its evidence missing. Both are exactly the exit-4 class, which is
 * why the derivation is "the categories that exit 4" rather than a second table.
 */
const FAULT_OUTCOME_CATEGORIES: readonly SimulationOutcomeCategory[] = SIMULATION_OUTCOME_CATEGORIES.filter((category) => exitCodeFor(category) === 4);

function isFaultOutcomeCategory(category: SimulationOutcomeCategory): boolean {
  return FAULT_OUTCOME_CATEGORIES.some((fault) => fault === category);
}

/**
 * The machine-checkable half of #113 Q2: a payload that reports runner faults under a
 * category outside the fault class is a contract breach. Null when it holds.
 *
 * Only this direction is an instance-level invariant - a clean exit-4 run
 * (`crashed()`, a check error, a watchdog timeout) carries no fault code. The other
 * direction ("every fault category has a fault-bearing producer") is a property of the
 * class, and `test/extension/contract.test.ts` measures it as a census over the real
 * exit legs instead of pretending one instance proves it.
 */
export function faultCategoryViolation(outcome: Pick<SimulationOutcome, "outcomeCategory" | "faultCodes">): string | null {
  if (outcome.faultCodes.length === 0) return null;
  if (isFaultOutcomeCategory(outcome.outcomeCategory)) return null;
  const codes = outcome.faultCodes.map((code) => JSON.stringify(code)).join(", ");
  return `runner faults ${codes} under ${JSON.stringify(outcome.outcomeCategory)}, which is not a fault category (${FAULT_OUTCOME_CATEGORIES.join(", ")})`;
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
  /**
   * The one content identity a run reports (identity #42, delivery contract #45
   * section 2). The retired `scenarioPath`/`targetPath` duplicates are gone with the
   * legacy module path (pi-workflow-simulator#68 item 3, #44 Resolution section 1):
   * two channels for the same fact are two facts waiting to disagree, and the
   * identity object already carries the path the run really read.
   */
  readonly scenarioIdentity: JsonScenarioIdentityV2 | null;
  /**
   * Document-level refusals in A1's vocabulary: invalid bytes, an unknown predicate,
   * a stale catalog entry. A preflight *environment* refusal (cwd, agent discovery,
   * target read) keeps its own `kind` in `message`, exactly as the legacy path does;
   * it is not a scenario issue and is not dressed up as one.
   */
  readonly issues: readonly ValidationIssue[];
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

/**
 * The verdict half of the table.
 *
 * `SIMULATION_ERROR` / `UNSUPPORTED` are verdict-level codes, not expectation
 * matches: a run that produced no behavioural judgement stays in its own bucket even
 * when the scenario predicted it. `PASS` and `VIOLATION` are judged by the
 * expectation alone, which is why a *precise reproduction* of a known defect - the
 * scenario expects the VIOLATION and gets it - is an `expectation-matched` exit 0,
 * not an exit 1.
 */
export function categoryForVerdict(verdict: SimulationVerdict, expectationMatched: boolean): SimulationOutcomeCategory {
  switch (verdict) {
    case "SIMULATION_ERROR":
      return "simulation-error";
    case "UNSUPPORTED":
      return "unsupported";
    case "VIOLATION":
    case "PASS":
      return expectationMatched ? "expectation-matched" : "expectation-unmatched";
    default:
      return rejectVerdict(verdict);
  }
}

/** Fail closed: a verdict outside the contract has no category, and inventing one would be a silent pass. */
function rejectVerdict(verdict: never): never {
  throw new TypeError(`unknown simulation verdict ${JSON.stringify(verdict)}: the contract has ${SIMULATION_VERDICTS.join(", ")}`);
}

/**
 * The outcome of a call that never became a simulation.
 *
 * Design #7 section 4 puts a usage error on exit 2 beside a refused preflight, and
 * this value is how a caller *receives* that: `usage-error` exists in
 * {@link SIMULATION_OUTCOME_CATEGORIES} and is produced here, instead of the
 * category being an enum member no code path could ever return.
 */
export function usageOutcome(message: string): SimulationOutcome {
  return {
    outcomeCategory: "usage-error",
    exitCode: exitCodeFor("usage-error"),
    verdict: null,
    expectationMatched: null,
    scenarioIdentity: null,
    issues: [],
    artifacts: null,
    failedChecks: [],
    faultCodes: [],
    checks: { passed: 0, failed: 0, error: 0 },
    calls: 0,
    message,
  };
}

/**
 * A refusal that happened *before* any simulation: the input was refused by name.
 *
 * It is the exit-2 shape every refusal shares (a usage error, an unsupported
 * format, a document the loader refused), so the four surfaces that produce one -
 * CLI `run`, CLI `validate`, both Codemode tools - cannot disagree about what "no
 * verdict was produced" looks like.
 */
export function refusedOutcome(issues: readonly ValidationIssue[], message: string): SimulationOutcome {
  return {
    outcomeCategory: "preflight-refused",
    exitCode: exitCodeFor("preflight-refused"),
    verdict: null,
    expectationMatched: null,
    scenarioIdentity: null,
    issues,
    artifacts: null,
    failedChecks: [],
    faultCodes: [],
    checks: { passed: 0, failed: 0, error: 0 },
    calls: 0,
    message,
  };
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
