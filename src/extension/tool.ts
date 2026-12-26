/**
 * The simulate_workflow tool (lane B2 + lane A4, #20/#53; exposure #108).
 *
 * Discovery is the drawer's job: exposure "deferred" keeps it out of the model's tool
 * list, reachable from codemode scripts and advertised through the workflow-simulator
 * App (pi-workflow-simulator#108 / pi-app-drawer#11).
 *
 * The tool is an adapter over the *same* entry the CLI uses: `simulateJson`, the only
 * pipeline there is (the legacy module path retired in pi-workflow-simulator#68). It
 * owns no pipeline, no report and no verdict, which is why "same input, same verdict,
 * same identity" holds between the two surfaces without either one re-implementing
 * the rule - including the refusal of a retired input suffix, which is the same
 * `scenario.unsupported-format` issue the CLI produces.
 *
 * The result is deliberately *not* the trajectory: a caller receives the outcome
 * category, the verdict, the failed check names, the identity, the located issues
 * and the artifact paths. Events stay in trace.jsonl and call params stay in
 * report.json.
 *
 * There is no "validation" argument and none is accepted: the preflight runs inside
 * the pipeline, so a caller cannot hand the simulator a validation transcript.
 */
import { describeOutcome, faultCategoryViolation, isFailingExitCode, refusedOutcome, usageOutcome, type SimulationOutcome } from "../report/index.ts";
import { ARTIFACTS_SUBDIR } from "../report/layout.ts";
import { simulateJson } from "../cli/json-simulation.ts";
import { sourceKindOf, unsupportedFormatIssue } from "../cli/source-kind.ts";
import { SIMULATION_DETAILS_RENDERERS, makeDetails } from "./details.ts";
import { readToolRequest, type ToolRequest } from "./request.ts";
import {
  OUTCOME_FIELD_SCHEMAS,
  SELECTOR_PARAMETERS,
  STRUCTURED_OUTCOME_FIELDS,
  closedOutputSchema,
  type StructuredOutcomeField,
} from "./schemas.ts";
import { SIMULATE_WORKFLOW_TOOL_NAME } from "./tool-names.ts";
import type { SimulatorToolDefinition, ToolResult } from "./types.ts";

/**
 * 首句（pi-workflow-simulator#115 = #112 resolution 定稿，逐字落地）。
 *
 * 首句是**检索面**（抽屉声明面 #95 ②「首句必须是中文动作句」）：中文动作句在前，
 * 英文释义退第二段。措辞是裁定过的分工——simulate 只宣称「重放执行 + 结构化结果 + 落盘产物」，
 * validate 只宣称「文档校验 + 不执行 + 不产报告」，两侧不互相宣称。
 */
const SIMULATE_WORKFLOW_FIRST_CLAUSE = "重放未改动的 workflow 脚本并按事故场景返回结构化结果。";

/**
 * The structured payload a Codemode script receives (matches the outputSchema).
 *
 * The payload and its schema are both derived from STRUCTURED_OUTCOME_FIELDS, so a
 * field added to one side without the other is a type error instead of a host-side
 * rejection of structuredContent in production.
 */
function structuredOutcome(outcome: SimulationOutcome): Readonly<Record<StructuredOutcomeField, unknown>> {
  return {
    outcomeCategory: outcome.outcomeCategory,
    exitCode: outcome.exitCode,
    verdict: outcome.verdict,
    expectationMatched: outcome.expectationMatched,
    scenarioIdentity: outcome.scenarioIdentity === null ? null : { ...outcome.scenarioIdentity },
    issues: outcome.issues.map((issue) => ({ ...issue })),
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

const DESCRIPTION = [
  SIMULATE_WORKFLOW_FIRST_CLAUSE,
  "Replays one unmodified pi-subagents workflow script against a trusted incident scenario with a Fake Launch,",
  // The root is the layout module's constant, not a second literal (pi-workflow-simulator#105).
  `writes report.json + trace.jsonl + summary.md under ${ARTIFACTS_SUBDIR}/<sourceKind>/<scenario-ref>/<scenarioSha>/<targetSha>/<run-id>/`,
  "and returns the structured outcome. It never dispatches a real sub-agent, model, tool or worktree, never",
  "fixes the workflow and never uploads anything.",
  "Give exactly one of scenario (absolute path) or catalogId (<family>/<name>); case selects one case of a pack.",
  "Exit codes: 0 expectation matched, 1 not matched, 2 preflight refused, 3 UNSUPPORTED, 4 SIMULATION_ERROR or report failure.",
].join(" ");

/** Everything except the handler: one object, so a second definition cannot drift. */
type ToolMetadata = Omit<SimulatorToolDefinition, "execute">;

const METADATA: ToolMetadata = {
  name: SIMULATE_WORKFLOW_TOOL_NAME,
  label: "Simulate workflow",
  description: DESCRIPTION,
  // Selector exclusivity is enforced by readToolRequest, not by a schema oneOf: a
  // host-side schema mismatch surfaces as an unstructured tool failure, while a
  // usage-error outcome is the same vocabulary the CLI uses for a bad call.
  parameters: SELECTOR_PARAMETERS,
  outputSchema: closedOutputSchema(STRUCTURED_OUTCOME_FIELDS, OUTCOME_FIELD_SCHEMAS),
  exposure: "deferred",
  namespace: {
    name: "pi-workflow-simulator",
    aliases: ["workflow-simulator", "pi_workflow_simulator"],
    description: "Replay unmodified pi-subagents workflow scripts against trusted incident scenarios.",
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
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
    details: makeDetails(SIMULATION_DETAILS_RENDERERS, outcome),
    structuredContent: structuredOutcome(outcome),
    isError: isFailingExitCode(outcome.exitCode),
  };
}

/**
 * Run-context seam: production registers the tool with no overrides, so the host's
 * real environment is used; a test injects env/homeDir/packageRoot because a probe
 * that quietly read the developer's ~/.pi would pass or fail for a reason the test
 * never declared.
 */
export interface SimulateWorkflowToolOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly packageRoot?: string;
}

/** The run-context fields both pipelines accept. */
function contextOf(options: SimulateWorkflowToolOptions, request: ToolRequest) {
  return {
    ...(request.cwd === null ? {} : { cwd: request.cwd }),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
  };
}

async function runTool(options: SimulateWorkflowToolOptions, params: unknown): Promise<ToolResult> {
  const read = readToolRequest(params, SIMULATE_WORKFLOW_TOOL_NAME);
  if (!read.ok) return usageResult(read.message);
  const { scenarioPath, catalogId, caseName } = read.request;
  let outcome: SimulationOutcome;
  if (scenarioPath !== null && sourceKindOf(scenarioPath) !== "json") {
    // Same refusal the CLI gives, before anything is read: the retired suffixes are
    // not scenarios, and a Codemode caller must not get a weaker answer than a shell.
    const issue = unsupportedFormatIssue(scenarioPath);
    outcome = refusedOutcome([issue], issue.message);
  } else {
    outcome = await simulateJson({
      ...contextOf(options, read.request),
      ...(scenarioPath === null ? {} : { scenarioPath }),
      ...(catalogId === null ? {} : { catalogId }),
      ...(caseName === null ? {} : { caseName }),
      ...(options.packageRoot === undefined ? {} : { packageRoot: options.packageRoot }),
    });
  }
  // `faultCodes` non-empty under a category outside the fault class is a contract
  // breach (decision #113 Q2): the call fails instead of returning a payload the
  // schema cannot explain.
  const breach = faultCategoryViolation(outcome);
  return {
    content: [
      {
        type: "text",
        text: breach === null ? describeOutcome(outcome) : `the outcome violates the tool contract: ${breach}`,
      },
    ],
    details: makeDetails(SIMULATION_DETAILS_RENDERERS, outcome),
    structuredContent: structuredOutcome(outcome),
    // Exit 2 and 4 mean "no judgement could be produced"; a VIOLATION is a
    // successful simulation and must not be surfaced as a tool failure.
    isError: isFailingExitCode(outcome.exitCode) || breach !== null,
  };
}

/** The definition the extension registers; only the run context is injectable. */
export function createSimulateWorkflowTool(options: SimulateWorkflowToolOptions = {}): SimulatorToolDefinition {
  return {
    ...METADATA,
    execute: (_toolCallId: string, params: unknown): Promise<ToolResult> => runTool(options, params),
  };
}


