import { closestMatch } from "./shared/edit-distance.ts";
export type AgentSource = "builtin" | "package" | "user" | "project" | "runtime";
const AGENT_SOURCE_PRIORITY: Record<AgentSource, number> = {
	builtin: 0,
	package: 1,
	user: 2,
	project: 3,
	runtime: 4,
};
function agentDefinitionPriority(definition: Pick<AgentConfig | AgentDiscoveryDiagnostic, "source" | "discoveryPriority">): number {
	return AGENT_SOURCE_PRIORITY[definition.source] * 1_000_000
		+ (definition.discoveryPriority ?? 0);
}
export function findBlockingAgentDiagnostic(name: string, agent: AgentConfig | readonly AgentConfig[] | undefined, diagnostics: AgentDiscoveryDiagnostic[] | undefined): AgentDiscoveryDiagnostic | undefined {
	const normalizedName = name.trim();
	const agents = Array.isArray(agent) ? agent : agent ? [agent] : [];
	let match: AgentDiscoveryDiagnostic | undefined;
	for (const diagnostic of diagnostics ?? []) {
		if ((diagnostic.runtimeName === normalizedName
			|| (diagnostic.name === normalizedName && (!diagnostic.packageSpecified
				|| diagnostic.runtimeName === undefined
				|| agents.some((agent) => agent.name === diagnostic.runtimeName && agent.localName === diagnostic.name))))
			&& (!match || agentDefinitionPriority(diagnostic) > agentDefinitionPriority(match))) {
			match = diagnostic;
		}
	}
	const highestPriority = Math.max(...agents.map(agentDefinitionPriority), -Infinity);
	return !agents.length || (match && agentDefinitionPriority(match) > highestPriority) ? match : undefined;
}
const MAX_LISTED_AGENTS = 30;
const MAX_LISTED_DESCRIPTION_CHARS = 80;

/** One line per agent the caller can launch instead, so a wrong name needs no separate list call. */
export function formatAvailableAgentLines(agents: readonly AgentConfig[]): string[] {
	const sorted = [...agents].sort((left, right) => left.name.localeCompare(right.name) || left.source.localeCompare(right.source));
	const lines = sorted.slice(0, MAX_LISTED_AGENTS).map((agent) => {
		const description = agent.description.replace(/\s+/gu, " ").trim();
		const short = description.length > MAX_LISTED_DESCRIPTION_CHARS ? `${description.slice(0, MAX_LISTED_DESCRIPTION_CHARS - 1).trimEnd()}…` : description;
		return `- ${agent.name} (${agent.source})${short ? ` — ${short}` : ""}`;
	});
	if (sorted.length > MAX_LISTED_AGENTS) lines.push(`+${sorted.length - MAX_LISTED_AGENTS} more; {action:"list"}`);
	return lines.length ? lines : ["- (none)"];
}
/** The closest agent name or alias when `name` looks like a typo of one. */
export function suggestAgentName(name: string, agents: readonly AgentConfig[]): string | undefined {
	return closestMatch(name.trim(), new Set(agents.flatMap((agent) => [agent.name, ...(agent.localName ? [agent.localName] : []), ...(agent.aliases ?? [])])));
}
function effectiveAgentMatch(matches: AgentConfig[]): { agent?: AgentConfig; error?: string } {
	const distinctNames = [...new Set(matches.map((agent) => agent.name))];
	if (distinctNames.length === 1) {
		const sourceRank = new Map<AgentConfig["source"], number>([["builtin", 0], ["package", 1], ["user", 2], ["project", 3], ["runtime", 4]]);
		const agent = [...matches].sort((a, b) => (sourceRank.get(b.source) ?? 0) - (sourceRank.get(a.source) ?? 0))[0];
		return agent ? { agent } : {};
	}
	return {};
}
export function resolveAgentName(name: string, agents: AgentConfig[]): { agent?: AgentConfig; error?: string } {
	const raw = name.trim();
	const canonical = agents.filter((agent) => agent.name === raw);
	if (canonical.length === 1) return canonical[0] ? { agent: canonical[0] } : {};
	if (canonical.length > 1) {
		const effective = effectiveAgentMatch(canonical);
		if (effective.agent) return effective;
		return { error: `Ambiguous agent name '${name}': ${canonical.map((agent) => agent.name).join(", ")}` };
	}

	const local = agents.filter((agent) => agent.localName === raw);
	if (local.length === 1) return local[0] ? { agent: local[0] } : {};
	if (local.length > 1) {
		const effective = effectiveAgentMatch(local);
		if (effective.agent) return effective;
		return { error: `Ambiguous local agent name '${name}': ${local.map((agent) => agent.name).join(", ")}` };
	}

	const aliases = agents.filter((agent) => agent.aliases?.includes(raw));
	if (aliases.length === 1) return aliases[0] ? { agent: aliases[0] } : {};
	if (aliases.length > 1) {
		const effective = effectiveAgentMatch(aliases);
		if (effective.agent) return effective;
		return { error: `Ambiguous agent alias '${name}': ${aliases.map((agent) => agent.name).join(", ")}` };
	}
	return {};
}
// --- type projection: AgentConfig@137-270
//
// Vendored: pi-subagents agent-name resolution, read-only and side-effect free.
// Source: pi-subagents v0.82.0, commit d85cc77024c745df19a84ed5b676ae2327331091.
// Upstream: src/agents/agents.ts (every line above), src/shared/edit-distance.ts (closestMatch, imported).
// License: MIT, Copyright (c) 2026 Nico Bailon - the full upstream text is in docs/vendor-manifest.md.
// Authored here: these comments and the two narrowed structural interfaces below, nothing else.
// Upstream's AgentConfig carries ~60 fields for launch configuration; name resolution reads
// six of them, so the interface is narrowed instead of copied. Every member below exists
// verbatim in the declared upstream range (test/vendor/provenance.ts checks each one).
// Why this file exists (pi-workflow-simulator#7 section 1, #12): a simulated preflight must
// reject a child agent name with the same canonical/local/alias rules and the same wording
// the real run uses, otherwise a scenario can go green on a name production would refuse.
export interface AgentConfig {
	name: string;
	localName?: string;
	description: string;
	aliases?: string[];
	source: AgentSource;
	discoveryPriority?: number;
}

// Authored: flattened view of upstream AgentDiscoveryDiagnostic (agents.ts:265 =
// ChainDiscoveryDiagnostic@259 plus 4 fields); only the fields findBlockingAgentDiagnostic reads.
export interface AgentDiscoveryDiagnostic {
	source: AgentSource;
	filePath: string;
	error: string;
	name?: string;
	runtimeName?: string;
	packageSpecified?: boolean;
	discoveryPriority?: number;
}
