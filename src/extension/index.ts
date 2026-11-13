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
 *
 * pi-workflow-simulator#95 (S4d, extension wave): this module publishes the default
 * registration and nothing else. The tool names, the payload field list and the two
 * factories are the *tool modules'* own facts, reachable through the registered
 * definition a host actually receives; re-exporting them here made a second address
 * for the same fact that only the test suite read.
 */
import { createSimulateWorkflowTool, type SimulateWorkflowToolOptions } from "./tool.ts";
import { createValidateWorkflowScenarioTool, type ValidateWorkflowScenarioToolOptions } from "./validate-tool.ts";
import type { ExtensionApi } from "./types.ts";

/**
 * The run context a registration may inject (pi-workflow-simulator#95).
 *
 * The pi host passes none of it, so production registers tools bound to the real
 * environment, the real home directory and the package root the process runs from. A
 * harness passes both halves so the tools it measures read a fixture instead of the
 * machine - the same seam the CLI entry exposes.
 */
interface ExtensionRunOptions {
  readonly simulate?: SimulateWorkflowToolOptions;
  readonly validate?: ValidateWorkflowScenarioToolOptions;
}

/** Registers the simulator's tools; separated from the default export so it can be re-run. */
function registerWorkflowSimulatorTools(pi: ExtensionApi, options: ExtensionRunOptions): void {
  pi.registerTool(createSimulateWorkflowTool(options.simulate ?? {}));
  pi.registerTool(createValidateWorkflowScenarioTool(options.validate ?? {}));
}

export default function piWorkflowSimulatorExtension(pi: ExtensionApi, options: ExtensionRunOptions = {}): void {
  registerWorkflowSimulatorTools(pi, options);
}
