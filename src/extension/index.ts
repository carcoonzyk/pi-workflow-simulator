/**
 * pi extension entry (lane B2 + lane A4, pi-workflow-simulator#20/#53).
 *
 * The factory registers two Codemode tools and nothing else:
 *
 * - simulate_workflow - run one scenario and write its evidence;
 * - validate_workflow_scenario - validate one scenario without simulating it.
 *
 * Both are exposed with exposure "codemode", so they are discoverable through
 * searchTools / describeTool instead of sitting in the model's tool list. The
 * factory starts nothing, opens nothing and holds no state - a factory that starts
 * timers or connections would run in invocations that never start a session.
 *
 * The registration is exercised by test/extension/registration.test.ts with a fake
 * host object, so "the tools are registered with these names and this exposure" is a
 * measured fact rather than a reading of this file.
 */
import { SIMULATE_WORKFLOW_TOOL } from "./tool.ts";
import { VALIDATE_WORKFLOW_SCENARIO_TOOL } from "./validate-tool.ts";
import type { ExtensionApi } from "./types.ts";

/** Stable extension identity, used by the registration test and by the package manifest. */
export const EXTENSION_NAME = "pi-workflow-simulator";

/** Every tool this package registers, in registration order. */
export const REGISTERED_TOOL_NAMES = ["simulate_workflow", "validate_workflow_scenario"] as const;

/** Registers the simulator's tools; separated from the default export so it can be re-run. */
export function registerWorkflowSimulatorTools(pi: ExtensionApi): void {
  pi.registerTool(SIMULATE_WORKFLOW_TOOL);
  pi.registerTool(VALIDATE_WORKFLOW_SCENARIO_TOOL);
}

export default function piWorkflowSimulatorExtension(pi: ExtensionApi): void {
  registerWorkflowSimulatorTools(pi);
}

export {
  SIMULATE_WORKFLOW_TOOL,
  SIMULATE_WORKFLOW_TOOL_NAME,
  STRUCTURED_OUTCOME_FIELDS,
  createSimulateWorkflowTool,
  readToolRequest,
  structuredOutcome,
  type SimulateWorkflowToolOptions,
  type ToolRequest,
} from "./tool.ts";
export {
  VALIDATE_OUTCOME_FIELDS,
  VALIDATE_WORKFLOW_SCENARIO_TOOL,
  VALIDATE_WORKFLOW_SCENARIO_TOOL_NAME,
  createValidateWorkflowScenarioTool,
  structuredValidationOutcome,
  type ValidateWorkflowScenarioToolOptions,
} from "./validate-tool.ts";
export type { ExtensionApi, SimulatorToolDefinition, TextContent, ToolResult } from "./types.ts";
