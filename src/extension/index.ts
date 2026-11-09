/**
 * pi extension entry (lane B2, pi-workflow-simulator#20 item 3).
 *
 * The factory does one thing: register `simulate_workflow` with
 * `exposure: "codemode"` so it is discoverable through `searchTools` /
 * `describeTool` and callable from Codemode scripts. It starts nothing, opens
 * nothing and holds no state - a factory that starts timers or connections would
 * run in invocations that never start a session.
 *
 * The registration is exercised by `test/extension/registration.test.ts` with a fake
 * host object, so "the tool is registered with this name and this exposure" is a
 * measured fact rather than a reading of this file.
 */
import { SIMULATE_WORKFLOW_TOOL } from "./tool.ts";
import type { ExtensionApi } from "./types.ts";

/** Stable extension identity, used by the registration test and by the package manifest. */
export const EXTENSION_NAME = "pi-workflow-simulator";

/** Registers the simulator's tools; separated from the default export so it can be re-run. */
export function registerWorkflowSimulatorTools(pi: ExtensionApi): void {
  pi.registerTool(SIMULATE_WORKFLOW_TOOL);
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
export type { ExtensionApi, SimulatorToolDefinition, TextContent, ToolResult } from "./types.ts";
