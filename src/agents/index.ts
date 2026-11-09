/**
 * Public surface of the agent-resolution lane (A2).
 *
 * A3 (pi-workflow-simulator#14) builds the preflight from here: `discoverAgentCatalog`
 * once per run, then `agentsDigest`/`createAgentNameError`/spawn budget from the
 * same catalog. Consumers must not import individual modules, so the resolver
 * implementation stays swappable without touching call sites.
 */

export * from "./catalog.ts";
export * from "./digest.ts";
export * from "./name-error.ts";
export * from "./spawn-budget.ts";

export {
  findBlockingAgentDiagnostic,
  resolveAgentName,
  suggestAgentName,
} from "../vendor/pi-subagents/agent-names.ts";
export type {
  AgentConfig,
  AgentDiscoveryDiagnostic,
  AgentSource,
} from "../vendor/pi-subagents/agent-names.ts";
