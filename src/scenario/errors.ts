import type { ScenarioFaultCode } from "./types.ts";

/**
 * A defect in the scenario's own data (result table or control steps).
 *
 * Design #3 makes every one of these a SIMULATION_ERROR rather than a check
 * failure, and design #21 requires the run to stop instead of silently
 * succeeding, so they are thrown while the run is being assembled - before the
 * kernel starts - and turned into a fault record by the runner.
 */
export class ScenarioTableError extends Error {
  readonly code: ScenarioFaultCode;

  constructor(code: ScenarioFaultCode, message: string) {
    super(message);
    this.name = "ScenarioTableError";
    this.code = code;
  }
}
