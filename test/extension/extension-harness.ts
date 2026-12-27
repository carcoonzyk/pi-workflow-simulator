/**
 * Extension registration harness (pi-workflow-simulator#95, S4d extension wave).
 *
 * The published surface of `src/extension/index.ts` is the default registration: a host
 * calls it with a `pi` object and receives two tool definitions. The tool modules'
 * factories and name/schema constants are their own module facts now, so a test that
 * wants an executable tool asks the registration for it - which is exactly what the
 * host does - instead of importing the factory from a barrel.
 *
 * The fake host is the same shape `test/extension/registration.test.ts` already used;
 * it lives here so every caller measures the same registration path.
 */
import piWorkflowSimulatorExtension from "../../src/extension/index.ts";
import type { SimulatorToolDefinition } from "../../src/extension/types.ts";

export interface Registered {
  readonly tools: readonly SimulatorToolDefinition[];
}

/**
 * Run the registration the package publishes and collect what it registered.
 *
 * `options` is the run context the host never passes: a harness uses it to bind the
 * tools to a fixture's discovery environment instead of the machine's.
 */
export function registerExtension(options: {
  readonly simulate?: { readonly env?: Readonly<Record<string, string | undefined>>; readonly homeDir?: string; readonly packageRoot?: string };
  readonly validate?: { readonly packageRoot?: string };
} = {}): Registered {
  const tools: SimulatorToolDefinition[] = [];
  piWorkflowSimulatorExtension(
    {
      registerTool(tool: SimulatorToolDefinition) {
        tools.push(tool);
      },
    },
    options,
  );
  return { tools };
}

/** The registered `simulate_workflow` definition. */
export function simulateTool(options: {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly packageRoot?: string;
} = {}): SimulatorToolDefinition {
  const tool = registerExtension({ simulate: options }).tools[0];
  if (tool === undefined) throw new Error("the extension registered no simulate_workflow tool");
  return tool;
}

/** The registered `validate_workflow_scenario` definition. */
export function validateTool(options: { readonly packageRoot?: string } = {}): SimulatorToolDefinition {
  const tool = registerExtension({ validate: options }).tools[1];
  if (tool === undefined) throw new Error("the extension registered no validate_workflow_scenario tool");
  return tool;
}
