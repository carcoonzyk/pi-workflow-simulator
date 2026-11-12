/**
 * Caller-usage refusals (lane A3, pi-workflow-simulator#52).
 *
 * Contract #43 section 2 and the delivery contract #45 section 2 keep two classes
 * apart: a *usage* error means the caller addressed the simulation wrongly (a pack
 * without a case, a case on a single scenario, a duplicated case selection), while
 * an *invalid* document means the bytes were read and refused. They have different
 * exit codes downstream (2 for both, but a different repair: fix the call vs fix
 * the file), so they are different values here rather than one prose message.
 */
export const SCENARIO_USAGE_CODES = [
  "unsupported-document",
  "case-required",
  "case-not-allowed",
  "unknown-case",
  "duplicate-case-selection",
  "invalid-case-reference",
] as const;
export type ScenarioUsageCode = (typeof SCENARIO_USAGE_CODES)[number];

/** Plain data, never an exception: the caller decides the process exit. */
export interface ScenarioUsageIssue {
  readonly code: ScenarioUsageCode;
  readonly message: string;
}

export function scenarioUsage(code: ScenarioUsageCode, message: string): ScenarioUsageIssue {
  return { code, message };
}
