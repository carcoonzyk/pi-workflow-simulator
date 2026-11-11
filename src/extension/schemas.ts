/**
 * JSON Schemas for the Codemode tools (lane A4, ticket #53).
 *
 * Kept in their own module for two reasons: the payload and its schema must be
 * derived from one field list (they are, in `tool.ts`), and the two tools share the
 * identity and issue schemas - a second hand-written copy would be exactly the drift
 * this project refuses to ship.
 */
import { SIMULATION_OUTCOME_CATEGORIES } from "../report/index.ts";

export const NULLABLE_STRING = { anyOf: [{ type: "string" }, { type: "null" }] } as const;

export const SCENARIO_IDENTITY_SCHEMA = {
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

export const VALIDATION_ISSUES_SCHEMA = {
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

export const ARTIFACTS_SCHEMA = {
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
  "scenarioPath",
  "targetPath",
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
  exitCode: { type: "number" },
  verdict: NULLABLE_STRING,
  expectationMatched: { anyOf: [{ type: "boolean" }, { type: "null" }] },
  scenarioPath: NULLABLE_STRING,
  targetPath: NULLABLE_STRING,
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

/** The two ways to name a file, plus the pack case; exclusivity is enforced in code. */
export const SELECTOR_PARAMETERS = {
  type: "object",
  additionalProperties: false,
  required: [],
  properties: {
    scenario: {
      type: "string",
      description:
        "Absolute path to the scenario. .scenario.json/.pack.json use the JSON v2 pipeline; .ts/.js/.mjs keep the legacy module path. Relative paths and package names are refused.",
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
