/**
 * pi extension entry (lane B2 + lane A4, pi-workflow-simulator#20/#53; drawer #108).
 *
 * The factory registers two tools and nothing else:
 *
 * - simulate_workflow - run one scenario and write its evidence;
 * - validate_workflow_scenario - validate one scenario without simulating it.
 *
 * Both are exposed with exposure "deferred": they are not declared to the model's tool
 * list and are reached through the `workflow-simulator` App, which this module also
 * puts on the `pi-app-drawer` shelf (pi-app-drawer#11/#20 decision 2). The factory
 * starts nothing, opens nothing and holds no state - a factory that started timers or
 * connections would run in invocations that never start a session.
 *
 * The registration is exercised by test/extension/registration.test.ts with a fake
 * host object, and the drawer seam by test/extension/app-drawer.test.ts, so "the tools
 * are registered with these names and this exposure" and "the App is queued and the
 * missing drawer is reported" are measured facts rather than a reading of this file.
 *
 * pi-workflow-simulator#95 (S4d, extension wave): this module publishes the default
 * registration and nothing else. The tool names, the payload field list and the two
 * factories are the *tool modules'* own facts, reachable through the registered
 * definition a host actually receives; re-exporting them here made a second address
 * for the same fact that only the test suite read.
 */
import { type DrawerAttempt, ensureAppRegistered } from "./app-drawer.ts";
import { createSimulateWorkflowTool, type SimulateWorkflowToolOptions } from "./tool.ts";
import { createValidateWorkflowScenarioTool, type ValidateWorkflowScenarioToolOptions } from "./validate-tool.ts";
import type { ExtensionApi, ExtensionContext, SimulatorToolDefinition } from "./types.ts";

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

/**
 * The drawer's final check (`session_start`): queued *and* claimed, or the host is told.
 *
 * Decision 2 forbids two escapes here: no fallback to `before_agent_start` (the App
 * never returns to the system prompt) and no disabling of the tools (an explicitly
 * named call must keep working). A missing drawer is a host configuration fact only a
 * human can fix, so it goes to `ui.notify` - a system message, not model context.
 */
function notifyDrawerProblem(ctx: ExtensionContext, attempt: DrawerAttempt): void {
  if (attempt.problem === null) return;
  ctx.ui.notify(`pi-workflow-simulator: ${attempt.problem.message}`, "error");
}

/** Registers the simulator's tools; separated from the default export so it can be re-run. */
function registerWorkflowSimulatorTools(pi: ExtensionApi, options: ExtensionRunOptions): readonly SimulatorToolDefinition[] {
  const tools = [
    createSimulateWorkflowTool(options.simulate ?? {}),
    createValidateWorkflowScenarioTool(options.validate ?? {}),
  ] as const;
  for (const tool of tools) pi.registerTool(tool);
  return tools;
}

export default function piWorkflowSimulatorExtension(pi: ExtensionApi, options: ExtensionRunOptions = {}): void {
  const tools = registerWorkflowSimulatorTools(pi, options);
  // The App advertises the names the definitions themselves carry: one source of truth,
  // so a tool added to the factory needs no second edit here.
  const toolNames = tools.map((tool) => tool.name);

  // Phase 1: queue as soon as the bridge is there, so a plugin loaded before the drawer
  // still gets claimed. There is no `ctx` here, so a fault is not reported - phase 2 is
  // the check point (decision 2: two phases, idempotent, a missing drawer is named).
  ensureAppRegistered(toolNames);

  if (typeof pi.on === "function") {
    // Phase 2: queue again (idempotent per bridge object) and check, once per session.
    pi.on("session_start", (_event, ctx) => {
      notifyDrawerProblem(ctx, ensureAppRegistered(toolNames));
    });
  }
}
