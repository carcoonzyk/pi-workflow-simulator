/**
 * `agentNameError`: upstream-compatible child-agent name rejection (lane A2).
 *
 * `validateWorkflowScript(script, { agentNameError })` asks the host to resolve one
 * statically named child agent (pi-subagents src/workflows/scripted-workflow.ts:
 * 1789-1812). The simulator must answer with the wording the real host answers,
 * otherwise a scenario would pass a name that production refuses.
 *
 * The wording and order of checks mirror the host closure in
 * pi-subagents src/runs/foreground/subagent-executor.ts:2637-2649:
 *
 *   blocked definition → "Agent '<name>' has invalid configuration: <error>"
 *   ambiguity          → the vendored `resolveAgentName` error, verbatim
 *   disabled           → "Agent '<name>' is disabled by a settings override."
 *   unknown            → "Unknown agent '<name>'. Did you mean '<suggestion>'?"
 *                        plus the available-agent list on the first unknown name
 *
 * Resolution itself is not re-implemented: it is the byte-identical vendored
 * `resolveAgentName`/`findBlockingAgentDiagnostic`/`suggestAgentName`.
 */

import {
  findBlockingAgentDiagnostic,
  formatAvailableAgentLines,
  resolveAgentName,
  suggestAgentName,
} from "../vendor/pi-subagents/agent-names.ts";
import type { AgentConfig, AgentDiscoveryDiagnostic } from "../vendor/pi-subagents/agent-names.ts";

export interface AgentNameResolution {
  /** Launchable definitions, in catalog order. */
  readonly agents: readonly AgentConfig[];
  /** Names that resolved to a disabled definition (upstream `disabledAgents`). */
  readonly disabledAgents?: readonly string[];
  /** Broken definition files (upstream `agentDiagnostics`). */
  readonly diagnostics?: readonly AgentDiscoveryDiagnostic[];
}

/**
 * Builds the `agentNameError` callback for the static validator.
 *
 * The returned function keeps the "list the available agents only once" state of
 * the host closure: a script with five bad names gets one full listing, not five.
 */
export function createAgentNameError(resolution: AgentNameResolution): (name: string) => string | undefined {
  const agents = [...resolution.agents];
  const disabled = new Set(resolution.disabledAgents ?? []);
  const diagnostics = resolution.diagnostics === undefined ? undefined : [...resolution.diagnostics];
  let listedAgents = false;

  return (name: string): string | undefined => {
    const resolved = resolveAgentName(name, agents);
    if (resolved.agent !== undefined || resolved.error !== undefined) {
      // A broken definition outranks a launchable one: the host refuses the name
      // instead of falling back to the lower-priority definition it could still see.
      const candidates =
        resolved.error !== undefined
          ? agents.filter((agent) => resolveAgentName(name, [agent]).agent !== undefined)
          : resolved.agent;
      const blocking = findBlockingAgentDiagnostic(name, candidates, diagnostics);
      if (blocking !== undefined) return `Agent '${name}' has invalid configuration: ${blocking.error}`;
      return resolved.error;
    }

    const isDisabled = disabled.has(name.trim());
    const suggestion = isDisabled ? undefined : suggestAgentName(name, agents);
    const problem = isDisabled
      ? `Agent '${name}' is disabled by a settings override.`
      : `Unknown agent '${name}'.${suggestion === undefined ? "" : ` Did you mean '${suggestion}'?`}`;
    if (listedAgents) return problem;
    listedAgents = true;
    return [`${problem} Available agents:`, ...formatAvailableAgentLines(agents)].join("\n");
  };
}
