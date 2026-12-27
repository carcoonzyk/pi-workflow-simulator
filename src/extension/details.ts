/**
 * The `details` payload of both leaves (pi-workflow-simulator#116, decision #113 Q1).
 *
 * `details` is not a second opinion about the outcome: it is the cheap projection a UI
 * renders when no one is going to parse anything. `structuredContent` stays the
 * complete, schema-checked payload for code (docs/tool-contract.md section 4).
 *
 * All three views derive from one field list per leaf: the payload builder, the
 * `outputSchema` and this projection read `STRUCTURED_OUTCOME_FIELDS` /
 * `VALIDATE_OUTCOME_FIELDS`. A field is left out of `details` by *name*
 * ({@link SIMULATION_DETAILS_OMITTED}), never by forgetting it: the renderers are a
 * mapped type over "the table minus the omitted ones", so adding a field to a table
 * without rendering it (or naming it as a diagnostic) is a type error here - the guard
 * #113 asks for - instead of a silently thinner UI payload.
 */
import type { SimulationOutcome } from "../report/outcome.ts";
import type { ValidationOutcome } from "../report/v2/validation-outcome.ts";
import {
  STRUCTURED_OUTCOME_FIELDS,
  VALIDATE_OUTCOME_FIELDS,
  type StructuredOutcomeField,
  type ValidationOutcomeField,
} from "./schemas.ts";

/**
 * Diagnostics of a simulation. They live in the report (and in `structuredContent`);
 * repeating a whole issue list on a `details` line is the trajectory-in-a-result that
 * the tool exists not to be.
 */
const SIMULATION_DETAILS_OMITTED = [
  "issues",
  "failedChecks",
  "faultCodes",
  "checks",
  "calls",
] as const satisfies readonly StructuredOutcomeField[];

type SimulationDetailsField = Exclude<StructuredOutcomeField, (typeof SIMULATION_DETAILS_OMITTED)[number]>;

/** One cheap renderer per field this plan keeps; the mapped type is the exhaustiveness guard. */
export const SIMULATION_DETAILS_RENDERERS = {
  outcomeCategory: (outcome: SimulationOutcome) => outcome.outcomeCategory,
  exitCode: (outcome: SimulationOutcome) => outcome.exitCode,
  verdict: (outcome: SimulationOutcome) => outcome.verdict,
  expectationMatched: (outcome: SimulationOutcome) => outcome.expectationMatched,
  scenarioIdentity: (outcome: SimulationOutcome) => outcome.scenarioIdentity,
  artifacts: (outcome: SimulationOutcome) => outcome.artifacts,
  message: (outcome: SimulationOutcome) => outcome.message,
} as const satisfies Readonly<Record<SimulationDetailsField, (outcome: SimulationOutcome) => unknown>>;

/** A validation payload has one diagnostic: the located issues. */
const VALIDATE_DETAILS_OMITTED = ["issues"] as const satisfies readonly ValidationOutcomeField[];

type ValidationDetailsField = Exclude<ValidationOutcomeField, (typeof VALIDATE_DETAILS_OMITTED)[number]>;

export const VALIDATE_DETAILS_RENDERERS = {
  status: (outcome: ValidationOutcome) => outcome.status,
  exitCode: (outcome: ValidationOutcome) => outcome.exitCode,
  scenarioIdentity: (outcome: ValidationOutcome) => outcome.scenarioIdentity,
  message: (outcome: ValidationOutcome) => outcome.message,
} as const satisfies Readonly<Record<ValidationDetailsField, (outcome: ValidationOutcome) => unknown>>;

/**
 * The one way a `details` payload is built: run the plan's renderers over the outcome.
 *
 * Both leaves and every branch inside them (a usage error, a refusal, a real run) go
 * through this function, so "the keys of a `details` line" has exactly one answer per
 * leaf. `test/extension/contract.test.ts` scans `src/extension` for a hand-written one.
 */
export function makeDetails<Outcome, Field extends string>(
  renderers: Readonly<Record<Field, (outcome: Outcome) => unknown>>,
  outcome: Outcome,
): Readonly<Record<Field, unknown>> {
  const rendered = Object.keys(renderers) as Field[];
  const details: Partial<Record<Field, unknown>> = {};
  for (const field of rendered) details[field] = renderers[field](outcome);
  // The shape is pinned by `renderers`; the assertion only states what the loop above
  // fills one key at a time.
  return details as Readonly<Record<Field, unknown>>;
}
