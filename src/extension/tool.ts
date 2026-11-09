/**
 * The `simulate_workflow` Codemode tool (lane B2, pi-workflow-simulator#20 item 3;
 * design #7 section 2).
 *
 * ```js
 * const result = await tools.simulate_workflow({ scenario: "/abs/scenario.ts" });
 * ```
 *
 * Discovery is on demand: `exposure: "codemode"` keeps it out of the model's tool
 * list and reachable through `searchTools` / `describeTool`, exactly as design #7
 * section 2 requires.
 *
 * The result is deliberately *not* the trajectory. A caller receives the outcome
 * category, the verdict, the failed check names, the artifact paths and the counts;
 * the events themselves stay in `trace.jsonl`, and the call params stay in
 * `report.json`. Returning them here would put an entire run into a model context
 * and invite the caller to quote evidence that belongs in a file.
 *
 * There is no `validation` argument and none is accepted: the preflight runs inside
 * the pipeline, so a caller cannot hand the simulator a validation transcript
 * (design #7 section 2, "不接 validation 转述").
 *
 * A malformed call is a `usage-error` outcome (exit 2) with `isError: true`, not an
 * exception: the same category the CLI reports for bad arguments, produced by a
 * value instead of an error, so the schema below never advertises a category this
 * surface cannot return.
 */
import { isAbsolute } from "node:path";
import { isNonEmptyString, isRecord } from "../contracts/primitives.ts";
import { SIMULATION_OUTCOME_CATEGORIES, describeOutcome, usageOutcome, type SimulationOutcome } from "../report/index.ts";
import { simulate } from "../cli/simulation.ts";
import type { SimulatorToolDefinition, ToolResult } from "./types.ts";

export const SIMULATE_WORKFLOW_TOOL_NAME = "simulate_workflow";

export type ToolRequest =
  | { readonly ok: true; readonly scenarioPath: string; readonly cwd: string | null }
  | { readonly ok: false; readonly message: string };

/**
 * Run-context seam.
 *
 * Production registers the tool with no overrides: the host runs it in the user's
 * real environment, and the CLI defaults to the same process environment, so both
 * surfaces discover the same agent catalog. A test injects `env`/`homeDir` because a
 * probe that quietly read the developer's `~/.pi` would pass or fail for a reason
 * the test never declared.
 */
export interface SimulateWorkflowToolOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
}

/** Argument validation; the module path itself is validated again by the loader. */
export function readToolRequest(params: unknown): ToolRequest {
  if (!isRecord(params)) return { ok: false, message: "simulate_workflow expects an object with a `scenario` field" };
  const scenario = params["scenario"];
  if (!isNonEmptyString(scenario)) return { ok: false, message: "`scenario` must be a non-empty absolute path to a scenario module" };
  const context = params["context"];
  if (context === undefined || context === null) return { ok: true, scenarioPath: scenario, cwd: null };
  if (!isRecord(context)) return { ok: false, message: "`context` must be an object when present" };
  const cwd = context["cwd"];
  if (cwd === undefined) return { ok: true, scenarioPath: scenario, cwd: null };
  if (!isNonEmptyString(cwd) || !isAbsolute(cwd)) {
    return { ok: false, message: `context.cwd must be an absolute path, got ${JSON.stringify(cwd)}` };
  }
  return { ok: true, scenarioPath: scenario, cwd };
}

/**
 * The structured payload's fields, in one place.
 *
 * The payload and its outputSchema are both derived from this list, so the two can
 * no longer be hand-written copies of the same key set: a field added to one side
 * without the other is a type error here instead of a host-side rejection of
 * structuredContent in production.
 */
export const STRUCTURED_OUTCOME_FIELDS = [
  "outcomeCategory",
  "exitCode",
  "verdict",
  "expectationMatched",
  "scenarioPath",
  "targetPath",
  "failedChecks",
  "faultCodes",
  "checks",
  "calls",
  "artifacts",
  "message",
] as const;

type StructuredOutcomeField = (typeof STRUCTURED_OUTCOME_FIELDS)[number];

/** The structured payload a Codemode script receives (matches the outputSchema). */
export function structuredOutcome(outcome: SimulationOutcome): Readonly<Record<StructuredOutcomeField, unknown>> {
  return {
    outcomeCategory: outcome.outcomeCategory,
    exitCode: outcome.exitCode,
    verdict: outcome.verdict,
    expectationMatched: outcome.expectationMatched,
    scenarioPath: outcome.scenarioPath,
    targetPath: outcome.targetPath,
    failedChecks: [...outcome.failedChecks],
    faultCodes: [...outcome.faultCodes],
    checks: { ...outcome.checks },
    calls: outcome.calls,
    artifacts:
      outcome.artifacts === null
        ? null
        : {
            reportPath: outcome.artifacts.reportPath,
            tracePath: outcome.artifacts.tracePath,
            summaryPath: outcome.artifacts.summaryPath,
          },
    message: outcome.message,
  };
}

const NULLABLE_STRING = { anyOf: [{ type: "string" }, { type: "null" }] } as const;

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

const PARAMETERS = {
  type: "object",
  additionalProperties: false,
  required: ["scenario"],
  properties: {
    scenario: {
      type: "string",
      description: "Absolute path to the scenario module (.ts/.js/.mjs). Relative paths and package names are refused.",
    },
    context: {
      type: "object",
      additionalProperties: false,
      properties: {
        cwd: {
          type: "string",
          description: "Explicit absolute run cwd used for agent discovery. Defaults to the scenario's own context.cwd; the shell cwd is never used.",
        },
      },
    },
  },
} as const;

/** One schema per field, keyed by the same list the payload is built from. */
const FIELD_SCHEMAS: Readonly<Record<StructuredOutcomeField, unknown>> = {
  // The enum is the shared category list itself, never a copy: report/outcome.ts is
  // the only place the category vocabulary is written down.
  outcomeCategory: { type: "string", enum: [...SIMULATION_OUTCOME_CATEGORIES] },
  exitCode: { type: "number" },
  verdict: NULLABLE_STRING,
  expectationMatched: { anyOf: [{ type: "boolean" }, { type: "null" }] },
  scenarioPath: NULLABLE_STRING,
  targetPath: NULLABLE_STRING,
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

const OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [...STRUCTURED_OUTCOME_FIELDS],
  properties: FIELD_SCHEMAS,
} as const;

const DESCRIPTION = [
  "Replays one unmodified pi-subagents workflow script against a trusted incident scenario with a Fake Launch,",
  "then writes report.json + trace.jsonl + summary.md under artifacts/runs/<scenario-id>/<target-digest>/<run-id>/",
  "and returns the structured outcome. It never dispatches a real sub-agent, model, tool or worktree, never",
  "fixes the workflow and never uploads anything.",
  "`scenario` must be an absolute path to a .ts/.js/.mjs scenario module; `context.cwd` is the explicit run cwd",
  "used for agent discovery (defaults to the scenario's own context.cwd, never the shell cwd).",
  "Exit codes: 0 expectation matched, 1 not matched, 2 preflight refused, 3 UNSUPPORTED, 4 SIMULATION_ERROR or report failure.",
].join(" ");

/** Everything except the handler: one object, so a second definition cannot drift. */
type ToolMetadata = Omit<SimulatorToolDefinition, "execute">;

const METADATA: ToolMetadata = {
  name: SIMULATE_WORKFLOW_TOOL_NAME,
  label: "Simulate workflow",
  description: DESCRIPTION,
  parameters: PARAMETERS,
  outputSchema: OUTPUT_SCHEMA,
  exposure: "codemode",
  namespace: {
    name: "pi-workflow-simulator",
    aliases: ["workflow-simulator", "pi_workflow_simulator"],
    description: "Replay unmodified pi-subagents workflow scripts against trusted incident scenarios.",
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
};

/**
 * A call the tool could not even read is exit 2 with usage-error - the same category
 * the CLI uses for a bad command line. Nothing ran, so there is no verdict, no
 * artifact and no path to invent: only the reason.
 */
function usageResult(message: string): ToolResult {
  const outcome = usageOutcome(message);
  return {
    content: [{ type: "text", text: describeOutcome(outcome) }],
    details: { outcomeCategory: outcome.outcomeCategory, exitCode: outcome.exitCode, verdict: null, reportPath: null },
    structuredContent: structuredOutcome(outcome),
    isError: true,
  };
}

async function runTool(options: SimulateWorkflowToolOptions, params: unknown): Promise<ToolResult> {
  const request = readToolRequest(params);
  if (!request.ok) return usageResult(request.message);
  const outcome = await simulate({
    scenarioPath: request.scenarioPath,
    ...(request.cwd === null ? {} : { cwd: request.cwd }),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
  });
  return {
    content: [{ type: "text", text: describeOutcome(outcome) }],
    details: {
      outcomeCategory: outcome.outcomeCategory,
      exitCode: outcome.exitCode,
      verdict: outcome.verdict,
      reportPath: outcome.artifacts?.reportPath ?? null,
    },
    structuredContent: structuredOutcome(outcome),
    // Exit 2 and 4 mean "no judgement could be produced"; a VIOLATION is a
    // successful simulation and must not be surfaced as a tool failure.
    isError: outcome.exitCode === 2 || outcome.exitCode === 4,
  };
}

/** The definition the extension registers; only the run context is injectable. */
export function createSimulateWorkflowTool(options: SimulateWorkflowToolOptions = {}): SimulatorToolDefinition {
  return {
    ...METADATA,
    execute: (_toolCallId: string, params: unknown): Promise<ToolResult> => runTool(options, params),
  };
}

/** Production registration: the process environment, no overrides. */
export const SIMULATE_WORKFLOW_TOOL: SimulatorToolDefinition = createSimulateWorkflowTool();
