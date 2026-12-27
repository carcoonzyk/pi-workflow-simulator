/**
 * JSON Schemas for the Codemode tools (lane A4, ticket #53).
 *
 * Kept in their own module for two reasons: the payload and its schema must be
 * derived from one field list (they are, in `tool.ts`), and the two tools share the
 * identity and issue schemas - a second hand-written copy would be exactly the drift
 * this project refuses to ship.
 */
import { SIMULATION_EXIT_CODES, SIMULATION_OUTCOME_CATEGORIES } from "../report/outcome.ts";
import { VALIDATION_EXIT_CODES } from "../report/v2/validation-outcome.ts";

const NULLABLE_STRING = { anyOf: [{ type: "string" }, { type: "null" }] } as const;

const SCENARIO_IDENTITY_SCHEMA = {
  anyOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["path", "contractVersion", "sha256", "sourceKind", "reference"],
      properties: {
        path: { type: "string" },
        contractVersion: { type: "number" },
        sha256: { type: "string" },
        sourceKind: { type: "string" },
        reference: { type: "string" },
      },
    },
    { type: "null" },
  ],
} as const;

const VALIDATION_ISSUES_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["code", "kind", "message", "pointer"],
    properties: {
      code: { type: "string" },
      kind: { type: "string" },
      message: { type: "string" },
      pointer: { type: "string" },
      line: { type: "number" },
      column: { type: "number" },
      offset: { type: "number" },
      schemaPath: { type: "string" },
    },
  },
} as const;

const ARTIFACTS_SCHEMA = {
  anyOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["reportPath", "tracePath", "summaryPath"],
      properties: { reportPath: { type: "string" }, tracePath: { type: "string" }, summaryPath: { type: "string" } },
    },
    { type: "null" },
  ],
} as const;

/**
 * Fields a simulation payload carries, in one place: the payload and its
 * outputSchema are both derived from this list.
 */
export const STRUCTURED_OUTCOME_FIELDS = [
  "outcomeCategory",
  "exitCode",
  "verdict",
  "expectationMatched",
  "scenarioIdentity",
  "issues",
  "failedChecks",
  "faultCodes",
  "checks",
  "calls",
  "artifacts",
  "message",
] as const;

export type StructuredOutcomeField = (typeof STRUCTURED_OUTCOME_FIELDS)[number];

/** One schema per field, keyed by the same list the payload is built from. */
export const OUTCOME_FIELD_SCHEMAS: Readonly<Record<StructuredOutcomeField, unknown>> = {
  // The enum is the shared category list itself, never a copy.
  outcomeCategory: { type: "string", enum: [...SIMULATION_OUTCOME_CATEGORIES] },
  // The enum is the exit-code vocabulary, never a second list (pi-workflow-simulator#116):
  // a schema that admits a code no run produces is a promise nobody keeps.
  exitCode: { type: "number", enum: [...SIMULATION_EXIT_CODES] },
  verdict: NULLABLE_STRING,
  expectationMatched: { anyOf: [{ type: "boolean" }, { type: "null" }] },
  scenarioIdentity: SCENARIO_IDENTITY_SCHEMA,
  issues: VALIDATION_ISSUES_SCHEMA,
  failedChecks: { type: "array", items: { type: "string" } },
  faultCodes: { type: "array", items: { type: "string" } },
  checks: {
    type: "object",
    additionalProperties: false,
    required: ["passed", "failed", "error"],
    properties: { passed: { type: "number" }, failed: { type: "number" }, error: { type: "number" } },
  },
  calls: { type: "number" },
  artifacts: ARTIFACTS_SCHEMA,
  message: { type: "string" },
};

/**
 * The validate leaf's payload, in the same shape as the simulation one - and in this
 * module for the same reason: the payload, its schema and the `details` projection are
 * three views of one list, so the list lives where the schema does
 * (pi-workflow-simulator#116).
 */
export const VALIDATE_OUTCOME_FIELDS = ["status", "exitCode", "issues", "scenarioIdentity", "message"] as const;

export type ValidationOutcomeField = (typeof VALIDATE_OUTCOME_FIELDS)[number];

export const VALIDATE_FIELD_SCHEMAS: Readonly<Record<ValidationOutcomeField, unknown>> = {
  status: { type: "string", enum: ["valid", "invalid"] },
  // A validation outcome can only ever carry these three (src/report/v2/validation-outcome.ts).
  exitCode: { type: "number", enum: [...VALIDATION_EXIT_CODES] },
  issues: VALIDATION_ISSUES_SCHEMA,
  scenarioIdentity: SCENARIO_IDENTITY_SCHEMA,
  message: { type: "string" },
};

/** The two ways to name a file, plus the pack case; exclusivity is enforced in code. */
export const SELECTOR_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  required: [],
  properties: {
    scenario: {
      type: "string",
      description:
        "Absolute path to a .scenario.json or .pack.json. Relative paths, package names and any other suffix are refused by name (scenario.unsupported-format): scenario modules are never executed.",
    },
    catalogId: {
      type: "string",
      description:
        "Published catalog reference <family>/<name>, resolved through catalog.index.json and cross-checked against the real bytes. Mutually exclusive with scenario.",
    },
    case: { type: "string", description: "Selects one case of a *.pack.json." },
    context: {
      type: "object",
      additionalProperties: false,
      properties: {
        cwd: {
          type: "string",
          description:
            "Explicit absolute run cwd used for agent discovery. Defaults to the scenario's own context.cwd; the shell cwd is never used.",
        },
      },
    },
  },
} as const;

/** `{...fields}` as a closed output schema (a JSON-Schema object, not a free-form value). */
export function closedOutputSchema(fields: readonly string[], schemas: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return { type: "object", additionalProperties: false, required: [...fields], properties: schemas };
}
