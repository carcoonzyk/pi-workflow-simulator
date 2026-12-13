/**
 * `ValidationOutcome` (delivery contract #45 section 2).
 *
 * Authoring validation is a different question from simulation, and the type says
 * so: there is no `verdict`, no `expectationMatched` and no artifact block. A green
 * `validate` therefore cannot be quoted as a PASS - it only says "this scenario could
 * be simulated".
 *
 * The exit-code table is enforced by {@link validateValidationOutcome} rather than
 * left to convention:
 *
 * | status  | exit | issues | meaning                                     |
 * | ------- | ---- | ------ | ------------------------------------------- |
 * | valid   | 0    | none   | readable, strictly valid, statically runnable |
 * | invalid | 2    | ≥1     | usage error or refused scenario bytes        |
 * | invalid | 4    | none   | the validator itself failed; **not** a verdict |
 *
 * Exit 4 carrying `status: "invalid"` with an empty issue list is what keeps an
 * internal fault from masquerading as an ordinary refusal: the two differ in the
 * exit code and in whether any issue explains the refusal.
 */
import type { ValidationIssue } from "../../scenario/json/issues.ts";
import type { JsonScenarioIdentityV2 } from "../../scenario/json/types.ts";

/**
 * The exit codes of the table above, in one place: the interface below and the tool's
 * JSON-Schema `enum` both derive from it, so a code the validator never produces is
 * not advertised to a Codemode caller (pi-workflow-simulator#116, decision #113 Q3).
 */
export const VALIDATION_EXIT_CODES = [0, 2, 4] as const;
type ValidationExitCode = (typeof VALIDATION_EXIT_CODES)[number];

export interface ValidationOutcome {
  readonly status: "valid" | "invalid";
  readonly exitCode: ValidationExitCode;
  readonly issues: readonly ValidationIssue[];
  readonly scenarioIdentity: JsonScenarioIdentityV2 | null;
  readonly message: string;
}

export function validOutcome(identity: JsonScenarioIdentityV2): ValidationOutcome {
  return {
    status: "valid",
    exitCode: 0,
    issues: [],
    scenarioIdentity: identity,
    message: `${identity.reference} is valid and could be simulated (${identity.sourceKind}, sha256 ${identity.sha256})`,
  };
}

export function invalidOutcome(issues: readonly ValidationIssue[]): ValidationOutcome {
  const first = issues[0];
  return {
    status: "invalid",
    exitCode: 2,
    issues,
    scenarioIdentity: null,
    message: issues.length === 0 ? "refused without a stated reason" : `${issues.length} issue(s): ${first === undefined ? "" : first.message}`,
  };
}

/** A validator fault: exit 4, no issues (none would be true), and never a verdict. */
export function internalFaultOutcome(message: string): ValidationOutcome {
  return { status: "invalid", exitCode: 4, issues: [], scenarioIdentity: null, message: `the validator failed: ${message}` };
}

const FORBIDDEN_FIELDS = ["verdict", "expectationMatched", "artifacts", "outcomeCategory", "failedChecks", "calls"] as const;

/** The exit-code table above, as a check a test can run on any outcome. */
export function validateValidationOutcome(value: unknown): readonly string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return ["a validation outcome must be an object"];
  const outcome = value as Readonly<Record<string, unknown>>;
  const problems: string[] = [];
  const status = outcome["status"];
  const exitCode = outcome["exitCode"];
  const issues = outcome["issues"];
  if (status !== "valid" && status !== "invalid") problems.push("status must be valid or invalid");
  const knownExitCodes: readonly unknown[] = VALIDATION_EXIT_CODES;
  if (!knownExitCodes.includes(exitCode)) problems.push(`exitCode must be one of ${VALIDATION_EXIT_CODES.join(", ")}`);
  if (!Array.isArray(issues)) problems.push("issues must be an array");
  const count = Array.isArray(issues) ? issues.length : -1;
  if (status === "valid" && exitCode !== 0) problems.push("a valid outcome must exit 0");
  if (status === "valid" && count !== 0) problems.push("a valid outcome cannot carry issues");
  if (status === "valid" && outcome["scenarioIdentity"] === null) problems.push("a valid outcome must name the identity it validated");
  if (status === "invalid" && exitCode === 2 && count < 1) problems.push("an exit-2 refusal must state at least one issue");
  if (status === "invalid" && exitCode === 4 && count !== 0) problems.push("an internal fault must not be dressed up as a located refusal");
  if (exitCode === 0 && status !== "valid") problems.push("exit 0 must mean valid");
  if (exitCode !== 0 && status !== "invalid") problems.push("a non-zero exit must mean invalid");
  for (const field of FORBIDDEN_FIELDS) {
    if (Object.hasOwn(outcome, field)) problems.push(`a validation outcome must not carry ${field}: validating is not simulating`);
  }
  return problems;
}
