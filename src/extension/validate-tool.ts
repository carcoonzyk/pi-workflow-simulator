/**
 * The validate_workflow_scenario tool (delivery contract #45 section 1; exposure #108).
 *
 * validate and simulate are different questions, and the two tools say so: this one
 * returns a ValidationOutcome, whose type has no verdict, no expectation comparison
 * and no artifacts. A green answer means "this scenario could be simulated", never
 * "the simulation passed".
 *
 * isError follows the exit code: 2 (refused) and 4 (validator fault) are tool
 * failures, 0 is a successful validation.
 */
import { isFailingExitCode } from "../report/outcome.ts";
import type { ValidationOutcome } from "../report/v2/validation-outcome.ts";
import { validateValidationOutcome } from "../report/v2/validation-outcome.ts";
import { validateScenario } from "../cli/validate.ts";
import { VALIDATE_DETAILS_RENDERERS, makeDetails } from "./details.ts";
import { readToolRequest } from "./request.ts";
import { VALIDATE_FIELD_SCHEMAS, VALIDATE_OUTCOME_FIELDS, closedOutputSchema, type ValidationOutcomeField } from "./schemas.ts";
import type { SimulatorToolDefinition, ToolResult } from "./types.ts";

const VALIDATE_WORKFLOW_SCENARIO_TOOL_NAME = "validate_workflow_scenario";

/**
 * 首句（pi-workflow-simulator#115 = #112 resolution 定稿，逐字落地）。
 *
 * 与 `simulate_workflow` 的分工由这一句说尽：validate 只宣称「文档校验 + 不执行 + 不产报告」，
 * 不宣称重放，也不宣称产物——那是 simulate 的那一半（#111 Q1 / #112）。
 */
const VALIDATE_WORKFLOW_SCENARIO_FIRST_CLAUSE = "校验场景文档的结构与引用，不执行目标。";

function structuredValidationOutcome(outcome: ValidationOutcome): Readonly<Record<ValidationOutcomeField, unknown>> {
  return {
    status: outcome.status,
    exitCode: outcome.exitCode,
    issues: outcome.issues.map((issue) => ({ ...issue })),
    scenarioIdentity: outcome.scenarioIdentity === null ? null : { ...outcome.scenarioIdentity },
    message: outcome.message,
  };
}

const DESCRIPTION = [
  VALIDATE_WORKFLOW_SCENARIO_FIRST_CLAUSE,
  "Reads one JSON scenario, runs the strict v2 validation and a static preflight (cwd + target digest),",
  "and reports issues[] with pointers and line numbers. It never executes the target, never launches anything,",
  "never writes a report and never produces a verdict - a valid answer only means the scenario could be simulated.",
  "Give exactly one of scenario (absolute path) or catalogId (<family>/<name>); case selects one case of a pack.",
  "Exit codes: 0 valid, 2 refused (usage or invalid scenario), 4 the validator itself failed.",
].join(" ");

const METADATA: Omit<SimulatorToolDefinition, "execute"> = {
  name: VALIDATE_WORKFLOW_SCENARIO_TOOL_NAME,
  label: "Validate workflow scenario",
  description: DESCRIPTION,
  parameters: {
    type: "object",
    additionalProperties: false,
    required: [],
    properties: {
      scenario: { type: "string", description: "Absolute path to a .scenario.json or .pack.json." },
      catalogId: { type: "string", description: "Published catalog reference <family>/<name>. Mutually exclusive with scenario." },
      case: { type: "string", description: "Selects one case of a *.pack.json." },
      context: {
        type: "object",
        additionalProperties: false,
        properties: {
          cwd: { type: "string", description: "Explicit absolute run cwd for the static preflight; never the shell directory." },
        },
      },
    },
  },
  outputSchema: closedOutputSchema(VALIDATE_OUTCOME_FIELDS, VALIDATE_FIELD_SCHEMAS),
  exposure: "deferred",
  namespace: {
    name: "pi-workflow-simulator",
    aliases: ["workflow-simulator", "pi_workflow_simulator"],
    description: "Validate a JSON scenario before simulating it.",
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

function describeValidation(outcome: ValidationOutcome): string {
  if (outcome.status === "valid") return "valid (exit 0): " + outcome.message;
  return "refused (exit " + String(outcome.exitCode) + "): " + outcome.message;
}

function resultOf(outcome: ValidationOutcome): ToolResult {
  const problems = validateValidationOutcome(outcome);
  const faulty = problems.length > 0;
  return {
    content: [{ type: "text", text: faulty ? "the validator produced an inconsistent outcome: " + problems.join("; ") : describeValidation(outcome) }],
    // The same derived projection the simulate leaf uses (decision #113 Q1): the
    // issues stay in the payload and in the report, never on the details line.
    details: makeDetails(VALIDATE_DETAILS_RENDERERS, outcome),
    structuredContent: structuredValidationOutcome(outcome),
    // Exit 0 is a validated document; 2 and 4 are "no answer" (docs/tool-contract.md).
    isError: isFailingExitCode(outcome.exitCode) || faulty,
  };
}

export interface ValidateWorkflowScenarioToolOptions {
  readonly packageRoot?: string;
}

function runTool(options: ValidateWorkflowScenarioToolOptions, params: unknown): ToolResult {
  const read = readToolRequest(params, VALIDATE_WORKFLOW_SCENARIO_TOOL_NAME);
  if (!read.ok) {
    // A call the tool cannot read is the same refusal the resolver would report, so it
    // is built from the same outcome and rendered by the same projection.
    const refused: ValidationOutcome = { status: "invalid", exitCode: 2, issues: [], scenarioIdentity: null, message: read.message };
    return {
      content: [{ type: "text", text: read.message }],
      details: makeDetails(VALIDATE_DETAILS_RENDERERS, refused),
      structuredContent: structuredValidationOutcome(refused),
      isError: isFailingExitCode(refused.exitCode),
    };
  }
  const request = read.request;
  const outcome = validateScenario({
    ...(request.scenarioPath === null ? {} : { scenarioPath: request.scenarioPath }),
    ...(request.catalogId === null ? {} : { catalogId: request.catalogId }),
    ...(request.caseName === null ? {} : { caseName: request.caseName }),
    ...(request.cwd === null ? {} : { cwd: request.cwd }),
    ...(options.packageRoot === undefined ? {} : { packageRoot: options.packageRoot }),
  });
  return resultOf(outcome);
}

/** The definition the extension registers; only the package root is injectable. */
export function createValidateWorkflowScenarioTool(options: ValidateWorkflowScenarioToolOptions = {}): SimulatorToolDefinition {
  return {
    ...METADATA,
    execute: (_toolCallId: string, params: unknown): Promise<ToolResult> => Promise.resolve(runTool(options, params)),
  };
}
