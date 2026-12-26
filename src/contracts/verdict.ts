/**
 * The four simulation verdicts (pi-workflow-simulator#6 Resolution).
 *
 * There is no fifth verdict and no alias: an expected verdict, a skipped run or
 * a missing result must be expressed as one of these values plus evidence,
 * never as an extra enum member.
 */
export const SIMULATION_VERDICTS = ["PASS", "VIOLATION", "SIMULATION_ERROR", "UNSUPPORTED"] as const;
export type SimulationVerdict = (typeof SIMULATION_VERDICTS)[number];

/**
 * Execution boundary outcome (pi-workflow-simulator#4 Resolution, section 4).
 * Kept separate from the verdict: a rejected target is not automatically a
 * VIOLATION, and a completed target returning `{ ok: false }` is still completed.
 */
export const EXECUTION_OUTCOMES = ["completed", "rejected", "unsupported", "simulation-error"] as const;
export type ExecutionOutcome = (typeof EXECUTION_OUTCOMES)[number];

/** Per-check status (pi-workflow-simulator#6 Resolution, section 2). */
export const CHECK_STATUSES = ["passed", "failed", "error"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

/**
 * Capability the simulator has not modelled. It is converted into UNSUPPORTED
 * with all three coordinates so it can never be mistaken for a script failure
 * or a silent skip (pi-workflow-simulator#4 Resolution, section 1).
 */
export interface UnsupportedCapability {
  /** Runtime surface, e.g. "runs.lanes". */
  readonly feature: string;
  /** Offending operation inside that surface. */
  readonly operation: string;
  /** Why the simulator refuses instead of guessing. */
  readonly reason: string;
}

export function isSimulationVerdict(value: unknown): value is SimulationVerdict {
  return typeof value === "string" && (SIMULATION_VERDICTS as readonly string[]).includes(value);
}

export function isExecutionOutcome(value: unknown): value is ExecutionOutcome {
  return typeof value === "string" && (EXECUTION_OUTCOMES as readonly string[]).includes(value);
}

export function isCheckStatus(value: unknown): value is CheckStatus {
  return typeof value === "string" && (CHECK_STATUSES as readonly string[]).includes(value);
}
