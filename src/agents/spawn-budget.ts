/**
 * Spawn budget for simulated runs (lane A2, pi-workflow-simulator#12).
 *
 * `validateWorkflowScript` rejects a script whose static launch plan needs more
 * children than `maxSubagentSpawnsPerRun` (pi-subagents src/workflows/
 * scripted-workflow.ts:2029-2038). A simulated preflight has to answer that check
 * with the same number the real run would use, so the resolution order below is a
 * mirror of upstream `resolveMaxSubagentSpawnsPerRun` (src/shared/types.ts:3073):
 *
 *   PI_SUBAGENT_MAX_SPAWNS_PER_RUN  →  configured value  →  64 (upstream default)
 *
 * This lane only resolves the budget. It does not preflight real launches and does
 * not enforce fan-out at runtime: that stays with the（simulated）kernel of A1/A3.
 */

/** Upstream default: `DEFAULT_MAX_SUBAGENT_SPAWNS_PER_RUN` (src/shared/types.ts:3071, v0.82.0). */
export const DEFAULT_MAX_SUBAGENT_SPAWNS_PER_RUN = 64;
export const MAX_SPAWN_BUDGET_ENV = "PI_SUBAGENT_MAX_SPAWNS_PER_RUN";
/** Provenance string recorded next to a resolved budget so the number is auditable. */
export const MAX_SPAWN_BUDGET_SOURCE =
  "pi-subagents v0.82.0 d85cc77024c745df19a84ed5b676ae2327331091 src/shared/types.ts:3071 DEFAULT_MAX_SUBAGENT_SPAWNS_PER_RUN";

export interface SpawnBudgetOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Value from the caller's configuration; env still wins, as upstream does. */
  readonly configured?: number;
}

export interface SpawnBudget {
  readonly limit: number;
  /** Where the number came from; `default` names the upstream constant above. */
  readonly source: "env" | "configured" | "default";
}

/**
 * Accepts a strictly positive integer, coercing numeric strings the way upstream
 * `normalizeNonNegativeInteger` does (src/shared/types.ts:3003), because the env
 * layer hands over strings. 0, negatives, fractions and junk mean "unset".
 */
export function normalizeMaxSubagentSpawnsPerRun(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed <= 0) return undefined;
  return parsed;
}

/** Resolves the configured child-launch ceiling: env → configured → upstream default. */
export function resolveMaxSubagentSpawnsPerRun(options: SpawnBudgetOptions = {}): number {
  return describeSpawnBudget(options).limit;
}

/** Same resolution, but also reports which layer supplied the value. */
export function describeSpawnBudget(options: SpawnBudgetOptions = {}): SpawnBudget {
  const env = options.env ?? process.env;
  const fromEnv = normalizeMaxSubagentSpawnsPerRun(env[MAX_SPAWN_BUDGET_ENV]);
  if (fromEnv !== undefined) return { limit: fromEnv, source: "env" };
  const configured = normalizeMaxSubagentSpawnsPerRun(options.configured);
  if (configured !== undefined) return { limit: configured, source: "configured" };
  return { limit: DEFAULT_MAX_SUBAGENT_SPAWNS_PER_RUN, source: "default" };
}
