import { validatePreflightResult } from "./preflight.ts";
import { isAbsolutePath, isCommitShaHex, isNonEmptyString, isNonNegativeInteger, isPositiveInteger, isRecord } from "./primitives.ts";
import { SCENARIO_CONTRACT_VERSION } from "./scenario.ts";
import { contractProblems, type ContractProblem, type ContractValidationResult } from "./validation-result.ts";
import { isCheckStatus, isExecutionOutcome, isSimulationVerdict } from "./verdict.ts";

interface CheckTally {
  passed: number;
  failed: number;
  error: number;
  failedNames: string[];
}

function tallyChecks(value: unknown, problems: ContractProblem[]): CheckTally {
  const tally: CheckTally = { passed: 0, failed: 0, error: 0, failedNames: [] };
  if (!Array.isArray(value)) {
    problems.push({ path: "checks", message: "must be an array of check records" });
    return tally;
  }
  const seen = new Set<string>();
  value.forEach((check, index) => {
    const path = `checks[${index}]`;
    if (!isRecord(check)) {
      problems.push({ path, message: "must be an object" });
      return;
    }
    const name = check["name"];
    if (!isNonEmptyString(name)) problems.push({ path: `${path}.name`, message: "must be a non-empty string" });
    else if (seen.has(name)) problems.push({ path: `${path}.name`, message: "duplicate check name" });
    else seen.add(name);
    const status = check["status"];
    if (!isCheckStatus(status)) {
      problems.push({ path: `${path}.status`, message: "must be passed, failed or error" });
      return;
    }
    tally[status] += 1;
    if (status === "failed" && isNonEmptyString(name)) tally.failedNames.push(name);
  });
  return tally;
}

function validateCalls(value: unknown, problems: ContractProblem[]): void {
  if (!Array.isArray(value)) {
    problems.push({ path: "calls", message: "must be an array of observed launches" });
    return;
  }
  value.forEach((call, index) => {
    const path = `calls[${index}]`;
    if (!isRecord(call)) {
      problems.push({ path, message: "must be an object" });
      return;
    }
    if (!isNonEmptyString(call["callId"])) problems.push({ path: `${path}.callId`, message: "must be a non-empty string" });
    if (!isNonEmptyString(call["key"])) problems.push({ path: `${path}.key`, message: "must be a non-empty string" });
    if (!isPositiveInteger(call["occurrence"])) problems.push({ path: `${path}.occurrence`, message: "must be a positive integer" });
    if (!isRecord(call["params"])) problems.push({ path: `${path}.params`, message: "must be an object" });
    if (!isNonNegativeInteger(call["openedAt"])) problems.push({ path: `${path}.openedAt`, message: "must be a monotonic event number" });
    if (typeof call["reused"] !== "boolean") problems.push({ path: `${path}.reused`, message: "must be a boolean" });
    const outcome = call["outcome"];
    if (outcome !== "fulfilled" && outcome !== "rejected" && outcome !== "pending") {
      problems.push({ path: `${path}.outcome`, message: 'must be "fulfilled", "rejected" or "pending"' });
      return;
    }
    const openedAt = call["openedAt"];
    const settledAt = call["settledAt"];
    if (outcome === "pending") {
      if (settledAt !== null) problems.push({ path: `${path}.settledAt`, message: "must be null while pending" });
      return;
    }
    if (!isNonNegativeInteger(settledAt)) {
      problems.push({ path: `${path}.settledAt`, message: "must be a monotonic event number once settled" });
    } else if (isNonNegativeInteger(openedAt) && settledAt < openedAt) {
      problems.push({ path: `${path}.settledAt`, message: "must not precede openedAt" });
    }
  });
}

function validateControls(value: unknown, problems: ContractProblem[]): void {
  if (!Array.isArray(value)) {
    problems.push({ path: "controls", message: "must be an array" });
    return;
  }
  value.forEach((control, index) => {
    const path = `controls[${index}]`;
    if (!isRecord(control)) {
      problems.push({ path, message: "must be an object" });
      return;
    }
    if (control["kind"] !== "resolve" && control["kind"] !== "timeout" && control["kind"] !== "stop") {
      problems.push({ path: `${path}.kind`, message: 'must be "resolve", "timeout" or "stop"' });
    }
    if (!isNonNegativeInteger(control["index"])) problems.push({ path: `${path}.index`, message: "must be a non-negative integer" });
    if (!isNonNegativeInteger(control["at"])) problems.push({ path: `${path}.at`, message: "must be a monotonic event number" });
    const targets = control["targets"];
    if (!Array.isArray(targets) || targets.length === 0) {
      problems.push({ path: `${path}.targets`, message: "must name at least one key@occurrence target" });
    } else if (!targets.every(isNonEmptyString)) {
      problems.push({ path: `${path}.targets`, message: "entries must be non-empty strings" });
    }
  });
}

/**
 * Shape check only: the three paths must be absolute. Existence is guaranteed by
 * the writer that lands the files (pi-workflow-simulator#7 section 3), not here —
 * this validator is pure and performs no IO, so a report can be validated before
 * its artifacts exist.
 */
function validateArtifacts(value: unknown, problems: ContractProblem[]): void {
  if (!isRecord(value)) {
    problems.push({ path: "artifacts", message: "must be an object" });
    return;
  }
  for (const key of ["reportPath", "tracePath", "summaryPath"] as const) {
    if (!isAbsolutePath(value[key])) problems.push({ path: `artifacts.${key}`, message: "must be an absolute path" });
  }
}

function validateCompatibilitySource(value: unknown, path: string, problems: ContractProblem[]): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be an object" });
    return;
  }
  const source: Readonly<Record<string, unknown>> = value;
  if (!isNonEmptyString(source["project"])) problems.push({ path: `${path}.project`, message: "must be a non-empty string" });
  if (!isNonEmptyString(source["version"])) problems.push({ path: `${path}.version`, message: "must be a non-empty string" });
  if (!isCommitShaHex(source["commit"])) {
    problems.push({ path: `${path}.commit`, message: "must be a full 40-character lowercase commit" });
  }
  if (!isNonEmptyString(source["license"])) problems.push({ path: `${path}.license`, message: "must be a non-empty string" });
}

/**
 * Pure report validator. Beyond shape checks it makes the two judgement rules
 * machine-checkable:
 *
 * 1. the verdict is exactly one of the four values: an expectation can never be
 *    written into `verdict`, and `expectation.matched` must agree with the
 *    verdict plus the failed-check set instead of redefining them;
 * 2. precedence: PASS needs every check passed and an ok preflight, VIOLATION
 *    cannot coexist with a check error, any check error forces SIMULATION_ERROR,
 *    and an unsupported execution can never be PASS or VIOLATION.
 */
export function validateReportV1(value: unknown): ContractValidationResult {
  const problems: ContractProblem[] = [];
  if (!isRecord(value)) return contractProblems([{ path: "", message: "report must be an object" }]);

  if (value["reportSchemaVersion"] !== 1) problems.push({ path: "reportSchemaVersion", message: "must be the report schema version 1" });

  const scenario = value["scenario"];
  if (!isRecord(scenario)) problems.push({ path: "scenario", message: "must be an object" });
  else {
    if (!isAbsolutePath(scenario["path"])) problems.push({ path: "scenario.path", message: "must be an absolute path" });
    if (scenario["contractVersion"] !== SCENARIO_CONTRACT_VERSION) {
      problems.push({ path: "scenario.contractVersion", message: `must be the scenario contract version ${SCENARIO_CONTRACT_VERSION}` });
    }
  }

  const target = value["target"];
  if (!isRecord(target)) problems.push({ path: "target", message: "must be an object" });
  else {
    if (!isAbsolutePath(target["path"])) problems.push({ path: "target.path", message: "must be an absolute path" });
    if (typeof target["sha256"] !== "string" || !/^[0-9a-f]{64}$/.test(target["sha256"])) {
      problems.push({ path: "target.sha256", message: "must be a lowercase sha256 hex digest" });
    }
  }

  const runtime = value["runtime"];
  if (!isRecord(runtime)) problems.push({ path: "runtime", message: "must be an object" });
  else {
    if (!isNonEmptyString(runtime["name"])) problems.push({ path: "runtime.name", message: "must be a non-empty string" });
    if (!isNonEmptyString(runtime["version"])) problems.push({ path: "runtime.version", message: "must be a non-empty string" });
    validateCompatibilitySource(runtime["compatibilitySource"], "runtime.compatibilitySource", problems);
  }

  const preflight = value["preflight"];
  const preflightResult = validatePreflightResult(preflight);
  for (const problem of preflightResult.problems) {
    problems.push({ path: problem.path === "" ? "preflight" : `preflight.${problem.path}`, message: problem.message });
  }

  validateCalls(value["calls"], problems);
  validateControls(value["controls"], problems);
  const tally = tallyChecks(value["checks"], problems);

  const execution = value["execution"];
  if (!isRecord(execution)) problems.push({ path: "execution", message: "must be an object" });
  else {
    if (!isExecutionOutcome(execution["outcome"])) {
      problems.push({ path: "execution.outcome", message: "must be completed, rejected, unsupported or simulation-error" });
    }
    if (execution["failureKind"] !== null && !isNonEmptyString(execution["failureKind"])) {
      problems.push({ path: "execution.failureKind", message: "must be a non-empty string or null" });
    }
    if (typeof execution["partial"] !== "boolean") problems.push({ path: "execution.partial", message: "must be a boolean" });
  }

  const verdict = value["verdict"];
  if (!isSimulationVerdict(verdict)) {
    problems.push({
      path: "verdict",
      message: "must be exactly one of PASS, VIOLATION, SIMULATION_ERROR, UNSUPPORTED (an expectation belongs in expectation, not verdict)",
    });
  }

  const expectation = value["expectation"];
  if (!isRecord(expectation)) problems.push({ path: "expectation", message: "must be an object" });
  else {
    if (!isSimulationVerdict(expectation["expectedVerdict"])) {
      problems.push({ path: "expectation.expectedVerdict", message: "must be one of the four simulation verdicts" });
    }
    if (typeof expectation["matched"] !== "boolean") problems.push({ path: "expectation.matched", message: "must be a boolean" });
    const failedChecks = expectation["failedChecks"];
    if (!Array.isArray(failedChecks) || !failedChecks.every(isNonEmptyString)) {
      problems.push({ path: "expectation.failedChecks", message: "must be an array of check names" });
    } else if (expectation["matched"] === true) {
      if (verdict !== expectation["expectedVerdict"]) {
        problems.push({ path: "expectation.matched", message: "cannot be true when the actual verdict differs from the expected verdict" });
      }
      if ([...failedChecks].sort().join(",") !== [...tally.failedNames].sort().join(",")) {
        problems.push({ path: "expectation.failedChecks", message: "must equal the failed check names when expectation.matched is true" });
      }
    }
  }

  validateArtifacts(value["artifacts"], problems);

  if (verdict === "PASS") {
    if (tally.failed > 0 || tally.error > 0) problems.push({ path: "verdict", message: "PASS requires every check to pass" });
    if (isRecord(preflight) && preflight["status"] !== "ok") {
      problems.push({ path: "verdict", message: "PASS requires an ok preflight: an unlocked source or digest cannot pass" });
    }
  }
  if (verdict === "VIOLATION") {
    if (tally.error > 0) problems.push({ path: "verdict", message: "VIOLATION cannot coexist with a check error; use SIMULATION_ERROR" });
    if (tally.failed === 0) problems.push({ path: "verdict", message: "VIOLATION requires at least one failed check" });
  }
  if (tally.error > 0 && verdict !== "SIMULATION_ERROR") {
    problems.push({ path: "verdict", message: "a check error forces SIMULATION_ERROR" });
  }
  if (isRecord(execution) && execution["outcome"] === "unsupported" && (verdict === "PASS" || verdict === "VIOLATION")) {
    problems.push({ path: "verdict", message: "an unsupported execution cannot produce PASS or VIOLATION" });
  }

  return contractProblems(problems);
}
