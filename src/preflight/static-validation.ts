/**
 * Static validation for the preflight (lane A3, pi-workflow-simulator#14).
 *
 * This module only *runs the vendored validator and translates its result*. It
 * does not re-implement a check: the agent-name resolver is A2's
 * `createAgentNameError` (which itself binds the vendored name resolver), and the
 * budget decision is `validateWorkflowScript` itself.
 *
 * The one derived number is `spawnBudget.required`, the statically proven child
 * launch minimum. The vendored validator computes it internally
 * (`staticWorkflowLaunchPlan`) but does not expose it, and re-deriving the plan
 * here would be a second implementation of the same fact - which is exactly how a
 * report starts disagreeing with the validator that produced it. Instead the
 * minimum is read out of the validator's own decision: the smallest budget at
 * which it stops reporting a spawn-budget error. That predicate is monotonically
 * decreasing in the budget because the plan does not depend on it, so a bisection
 * over the validator's verdict yields the exact count without parsing messages.
 */
import type { PreflightError, PreflightValidation, SpawnBudget } from "../contracts/preflight.ts";
import {
  agentConfigsOf,
  createAgentNameError,
  discoveryDiagnosticsOf,
  type AgentCatalog,
} from "../agents/index.ts";
import { validateWorkflowScript, type WorkflowScriptValidationResult } from "../vendor/pi-subagents/index.ts";

/** Upper bound for the bisection; a script needing more static launches is refused as unmeasurable. */
const MAX_PROBE_BUDGET = 1 << 16;

export interface StaticValidationOutcome {
  readonly validation: PreflightValidation;
  readonly spawnBudget: SpawnBudget;
  /** Preflight failures named by cause: an agent defect is not a generic script defect. */
  readonly errors: readonly PreflightError[];
}

/** The smallest configured budget at which the vendored validator reports no spawn-budget error. */
export function staticLaunchMinimum(script: string): number {
  const reportsBudget = (budget: number): boolean =>
    validateWorkflowScript(script, { maxSubagentSpawnsPerRun: budget }).errors.some((issue) => issue.kind === "spawn-budget");

  if (!reportsBudget(0)) return 0;
  let high = 1;
  while (reportsBudget(high)) {
    high *= 2;
    if (high > MAX_PROBE_BUDGET) {
      throw new Error(`the vendored validator still reports a spawn-budget error at ${high / 2} child launches; the static plan cannot be measured`);
    }
  }
  let low = 0;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (reportsBudget(middle)) low = middle;
    else high = middle;
  }
  return high;
}

function toValidation(result: WorkflowScriptValidationResult): PreflightValidation {
  return {
    ok: result.ok,
    errors: result.errors.map((issue) => ({
      message: issue.message,
      ...(issue.line === undefined ? {} : { line: issue.line }),
      ...(issue.column === undefined ? {} : { column: issue.column }),
      ...(issue.kind === undefined ? {} : { kind: issue.kind }),
    })),
    warnings: (result.warnings ?? []).map((warning) => ({ message: warning.message, kind: warning.kind })),
  };
}

/** Runs the vendored validator with the catalog the run would really use. */
export function validateForPreflight(catalog: AgentCatalog, script: string): StaticValidationOutcome {
  const limit = catalog.maxSubagentSpawnsPerRun;
  const agentNameError = createAgentNameError({
    agents: agentConfigsOf(catalog.agents),
    disabledAgents: catalog.disabledAgents,
    diagnostics: discoveryDiagnosticsOf(catalog),
  });
  const result = validateWorkflowScript(script, { maxSubagentSpawnsPerRun: limit, agentNameError });
  const required = staticLaunchMinimum(script);

  const errors: PreflightError[] = result.errors.map((issue) => ({
    // `agent` is the cause the reporter must see; `validation` covers everything
    // else the script itself is wrong about, the spawn budget included.
    kind: issue.kind === "agent" ? "agent" : "validation",
    message: issue.message,
  }));
  if (required > limit && !result.errors.some((issue) => issue.kind === "spawn-budget")) {
    errors.push({
      kind: "validation",
      message: `workflowScript statically requires ${required} child launch(es); the configured ceiling is ${limit}.`,
    });
  }

  return { validation: toValidation(result), spawnBudget: { limit, required }, errors };
}
