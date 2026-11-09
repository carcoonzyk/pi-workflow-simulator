import { isAbsolutePath, isCommitShaHex, isNonEmptyString, isNonNegativeInteger, isRecord, isSha256Hex } from "./primitives.ts";
import { contractProblems, type ContractProblem, type ContractValidationResult } from "./validation-result.ts";

/** Preflight contract version. Bumping it is a breaking change for reports. */
export const PREFLIGHT_CONTRACT_VERSION = 1;

/** Anonymous agent scope only: the simulator never uses a caller's implicit shell cwd. */
export const AGENT_SCOPE = "both" as const;
export type AgentScope = typeof AGENT_SCOPE;

export interface PreflightValidationIssue {
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
  /** Upstream kinds such as "agent" or "spawn-budget"; free-form by design. */
  readonly kind?: string;
}

export interface PreflightValidationWarning {
  readonly message: string;
  readonly kind: string;
}

/**
 * Static validation evidence, shaped after the vendored validator result
 * (pi-workflow-simulator#5 research: `{ ok, errors, warnings }`).
 */
export interface PreflightValidation {
  readonly ok: boolean;
  readonly errors: readonly PreflightValidationIssue[];
  readonly warnings: readonly PreflightValidationWarning[];
}

/** Read-only agent resolve record; A2 owns discovery, A0 owns the shape. */
export interface PreflightAgent {
  readonly name: string;
  /** Discovery origin ("user" / "project" / ...), not an agent role. */
  readonly source: string;
  /** Resolved definition path, null when the agent is registered without a file. */
  readonly path: string | null;
}

/** Configured child-launch ceiling versus the statically required minimum. */
export interface SpawnBudget {
  readonly limit: number;
  readonly required: number;
}

/**
 * Why preflight refused to start the simulation (CLI exit code 2).
 *
 * `cwd` is its own kind and not a `scenario` defect (pi-workflow-simulator#14):
 * the run context is a caller-supplied input, so omitting it is neither a broken
 * scenario nor a broken target, and folding it into either would name the wrong
 * thing in the report. Design #7 section 2 forbids falling back to the shell cwd.
 */
export const PREFLIGHT_ERROR_KINDS = ["cwd", "scenario", "target", "args", "agent", "validation", "source"] as const;
export type PreflightErrorKind = (typeof PREFLIGHT_ERROR_KINDS)[number];

export interface PreflightError {
  readonly kind: PreflightErrorKind;
  readonly message: string;
}

export interface PreflightTarget {
  readonly path: string;
  readonly sha256: string;
}

export interface PreflightScenarioIdentity {
  readonly path: string;
  /** Scenario contract version (pi-workflow-simulator#3 Resolution). */
  readonly contractVersion: 1;
}

/**
 * Fixed provenance of the vendored capability set. Recorded per run so a report
 * can never claim "official upstream approval" (pi-workflow-simulator#7 section 1).
 */
export interface CompatibilitySource {
  readonly project: string;
  readonly version: string;
  /** Full 40-character commit; abbreviations are rejected. */
  readonly commit: string;
  readonly license: string;
}

export interface PreflightResult {
  readonly status: "ok" | "failed";
  readonly cwd: string;
  readonly agentScope: AgentScope;
  readonly agentsDigest: string;
  readonly agents: readonly PreflightAgent[];
  readonly spawnBudget: SpawnBudget;
  readonly validation: PreflightValidation;
  readonly args: Readonly<Record<string, unknown>>;
  readonly target: PreflightTarget;
  readonly scenario: PreflightScenarioIdentity;
  readonly compatibilitySource: CompatibilitySource;
  readonly errors: readonly PreflightError[];
}

function validateAgents(value: unknown, problems: ContractProblem[]): void {
  if (!Array.isArray(value)) {
    problems.push({ path: "agents", message: "must be an array of resolved agents" });
    return;
  }
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    const path = `agents[${index}]`;
    if (!isRecord(entry)) {
      problems.push({ path, message: "must be an object" });
      return;
    }
    if (!isNonEmptyString(entry["name"])) problems.push({ path: `${path}.name`, message: "must be a non-empty string" });
    else if (seen.has(entry["name"].trim())) problems.push({ path: `${path}.name`, message: "duplicate resolved agent name" });
    else seen.add(entry["name"].trim());
    if (!isNonEmptyString(entry["source"])) problems.push({ path: `${path}.source`, message: "must be a non-empty string" });
    if (!(entry["path"] === null || isNonEmptyString(entry["path"]))) {
      problems.push({ path: `${path}.path`, message: "must be a non-empty string or null" });
    }
  });
}

function validateValidation(value: unknown, problems: ContractProblem[]): boolean {
  if (!isRecord(value)) {
    problems.push({ path: "validation", message: "must be an object" });
    return false;
  }
  const ok = value["ok"];
  if (typeof ok !== "boolean") problems.push({ path: "validation.ok", message: "must be a boolean" });
  const errors = value["errors"];
  if (!Array.isArray(errors)) {
    problems.push({ path: "validation.errors", message: "must be an array" });
  } else {
    errors.forEach((issue, index) => {
      if (!isRecord(issue) || !isNonEmptyString(issue["message"])) {
        problems.push({ path: `validation.errors[${index}].message`, message: "must be a non-empty string" });
      }
    });
    if (ok === true && errors.length > 0) problems.push({ path: "validation.ok", message: "cannot be true while validation.errors is non-empty" });
    if (ok === false && errors.length === 0) problems.push({ path: "validation.ok", message: "cannot be false without at least one validation error" });
  }
  const warnings = value["warnings"];
  if (!Array.isArray(warnings)) problems.push({ path: "validation.warnings", message: "must be an array" });
  else
    warnings.forEach((warning, index) => {
      if (!isRecord(warning) || !isNonEmptyString(warning["message"]) || !isNonEmptyString(warning["kind"])) {
        problems.push({ path: `validation.warnings[${index}]`, message: "must be an object with non-empty message and kind" });
      }
    });
  return ok === true;
}

/**
 * Pure preflight validator. It enforces the identity/completeness rules that
 * keep an unverified run from ever reaching a PASS:
 *
 * - `status: "ok"` with any recorded error is self-contradictory;
 * - `status: "failed"` must name at least one error;
 * - an ok run must carry clean validation evidence and a satisfied spawn budget;
 * - cwd, target digest, agent digest and full commit must be locked.
 */
export function validatePreflightResult(value: unknown): ContractValidationResult {
  const problems: ContractProblem[] = [];
  if (!isRecord(value)) return contractProblems([{ path: "", message: "preflight result must be an object" }]);

  const status = value["status"];
  if (status !== "ok" && status !== "failed") problems.push({ path: "status", message: 'must be "ok" or "failed"' });
  if (!isAbsolutePath(value["cwd"])) problems.push({ path: "cwd", message: "must be an explicit absolute path" });
  if (value["agentScope"] !== AGENT_SCOPE) problems.push({ path: "agentScope", message: `must be "${AGENT_SCOPE}"` });
  if (!isSha256Hex(value["agentsDigest"])) problems.push({ path: "agentsDigest", message: "must be a lowercase sha256 hex digest" });

  validateAgents(value["agents"], problems);

  const budget = value["spawnBudget"];
  let budgetOk = false;
  if (!isRecord(budget)) problems.push({ path: "spawnBudget", message: "must be an object" });
  else {
    const limit = budget["limit"];
    const required = budget["required"];
    if (!isNonNegativeInteger(limit)) problems.push({ path: "spawnBudget.limit", message: "must be a non-negative integer" });
    if (!isNonNegativeInteger(required)) problems.push({ path: "spawnBudget.required", message: "must be a non-negative integer" });
    budgetOk = isNonNegativeInteger(limit) && isNonNegativeInteger(required) && required <= limit;
  }

  const validationOk = validateValidation(value["validation"], problems);

  if (!isRecord(value["args"])) problems.push({ path: "args", message: "must be an object (normalized workflow args)" });

  const target = value["target"];
  if (!isRecord(target)) problems.push({ path: "target", message: "must be an object" });
  else {
    if (!isAbsolutePath(target["path"])) problems.push({ path: "target.path", message: "must be an absolute path" });
    if (!isSha256Hex(target["sha256"])) problems.push({ path: "target.sha256", message: "must be a lowercase sha256 hex digest" });
  }

  const scenario = value["scenario"];
  if (!isRecord(scenario)) problems.push({ path: "scenario", message: "must be an object" });
  else {
    if (!isAbsolutePath(scenario["path"])) problems.push({ path: "scenario.path", message: "must be an absolute path" });
    if (scenario["contractVersion"] !== 1) problems.push({ path: "scenario.contractVersion", message: "must be the scenario contract version 1" });
  }

  const source = value["compatibilitySource"];
  if (!isRecord(source)) problems.push({ path: "compatibilitySource", message: "must be an object" });
  else {
    if (!isNonEmptyString(source["project"])) problems.push({ path: "compatibilitySource.project", message: "must be a non-empty string" });
    if (!isNonEmptyString(source["version"])) problems.push({ path: "compatibilitySource.version", message: "must be a non-empty string" });
    if (!isCommitShaHex(source["commit"])) problems.push({ path: "compatibilitySource.commit", message: "must be a full 40-character lowercase commit" });
    if (!isNonEmptyString(source["license"])) problems.push({ path: "compatibilitySource.license", message: "must be a non-empty string" });
  }

  const errors = value["errors"];
  if (!Array.isArray(errors)) problems.push({ path: "errors", message: "must be an array" });
  else
    errors.forEach((error, index) => {
      const path = `errors[${index}]`;
      if (!isRecord(error)) problems.push({ path, message: "must be an object" });
      else {
        if (typeof error["kind"] !== "string" || !(PREFLIGHT_ERROR_KINDS as readonly string[]).includes(error["kind"])) {
          problems.push({ path: `${path}.kind`, message: `must be one of ${PREFLIGHT_ERROR_KINDS.join(", ")}` });
        }
        if (!isNonEmptyString(error["message"])) problems.push({ path: `${path}.message`, message: "must be a non-empty string" });
      }
    });

  if (Array.isArray(errors)) {
    if (status === "ok" && errors.length > 0) {
      problems.push({ path: "status", message: "cannot be \"ok\" while errors are recorded" });
    }
    if (status === "failed" && errors.length === 0) {
      problems.push({ path: "status", message: 'cannot be "failed" without naming at least one error' });
    }
  }
  if (status === "ok" && !validationOk) problems.push({ path: "validation", message: "must report ok: true for a successful preflight" });
  if (status === "ok" && isRecord(budget) && !budgetOk) {
    problems.push({ path: "spawnBudget", message: "required child launches must not exceed the configured limit" });
  }

  return contractProblems(problems);
}
