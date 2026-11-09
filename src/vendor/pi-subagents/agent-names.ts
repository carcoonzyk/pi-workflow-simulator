/**
 * Vendored: pi-subagents agent-name resolution, read-only and side-effect free.
 *
 * Source: pi-subagents v0.82.0, commit d85cc77024c745df19a84ed5b676ae2327331091
 * Upstream files: src/agents/agents.ts, src/shared/edit-distance.ts
 * License: MIT — Copyright (c) 2026 Nico Bailon (upstream LICENSE, verbatim copy
 * of the carried regions). Provenance is enforced by
 * src/vendor/manifest/agent-names.json and test/agents/vendor-regions.test.ts.
 *
 * Why it exists (pi-workflow-simulator#7 section 1, #12): a simulated preflight
 * must reject a child agent name with the same canonical/local/alias rules and
 * the same wording the real run uses, otherwise a scenario can go green on a
 * name that production would refuse. Nothing here launches, dispatches, writes
 * or reads the filesystem: the functions filter arrays and format strings.
 *
 * Authored here (not upstream): this header, the region markers, and the
 * minimal structural types below. Upstream's AgentConfig carries ~60 fields for
 * launch configuration; name resolution reads five of them, so the interface is
 * narrowed instead of copied. Every REGION block is byte-identical to the
 * upstream line range printed in its marker — tabs included, no reformatting.
 */

// #region upstream:src/agents/agents.ts:37-37
export type AgentSource = "builtin" | "package" | "user" | "project" | "runtime";
// #endregion

/**
 * Authored minimal subset of upstream `AgentConfig` (src/agents/agents.ts:137):
 * the fields name resolution, suggestion and listing actually read.
 */
export interface AgentConfig {
	name: string;
	localName?: string;
	description: string;
	aliases?: string[];
	source: AgentSource;
	discoveryPriority?: number;
}

/**
 * Authored minimal subset of upstream `AgentDiscoveryDiagnostic`
 * (src/agents/agents.ts:265, itself `ChainDiscoveryDiagnostic` + 4 fields):
 * flattened because only these fields are read by findBlockingAgentDiagnostic.
 */
export interface AgentDiscoveryDiagnostic {
	source: AgentSource;
	filePath: string;
	error: string;
	name?: string;
	runtimeName?: string;
	packageSpecified?: boolean;
	discoveryPriority?: number;
}

// #region upstream:src/agents/agents.ts:272-278
const AGENT_SOURCE_PRIORITY: Record<AgentSource, number> = {
	builtin: 0,
	package: 1,
	user: 2,
	project: 3,
	runtime: 4,
};
// #endregion upstream:src/agents/agents.ts:272-278

// #region upstream:src/agents/agents.ts:280-283
function agentDefinitionPriority(definition: Pick<AgentConfig | AgentDiscoveryDiagnostic, "source" | "discoveryPriority">): number {
	return AGENT_SOURCE_PRIORITY[definition.source] * 1_000_000
		+ (definition.discoveryPriority ?? 0);
}
// #endregion upstream:src/agents/agents.ts:280-283

// #region upstream:src/agents/agents.ts:285-300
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
// #endregion upstream:src/agents/agents.ts:285-300

// #region upstream:src/agents/agents.ts:349-362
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
// #endregion upstream:src/agents/agents.ts:349-362

// #region upstream:src/agents/agents.ts:364-367
/** The closest agent name or alias when `name` looks like a typo of one. */
export function suggestAgentName(name: string, agents: readonly AgentConfig[]): string | undefined {
	return closestMatch(name.trim(), new Set(agents.flatMap((agent) => [agent.name, ...(agent.localName ? [agent.localName] : []), ...(agent.aliases ?? [])])));
}
// #endregion upstream:src/agents/agents.ts:364-367

// #region upstream:src/agents/agents.ts:725-729
function normalizeAgentAliases(rawAliases: string[] | undefined, agentName: string): string[] | undefined {
	const aliases = [...new Set((rawAliases ?? []).map((alias) => alias.trim()).filter(Boolean))]
		.filter((alias) => alias !== agentName);
	return aliases.length > 0 ? aliases : undefined;
}
// #endregion upstream:src/agents/agents.ts:725-729

// Authored: upstream keeps this helper module-private; the catalog reuses it.
export { normalizeAgentAliases };

// #region upstream:src/agents/agents.ts:731-739
function effectiveAgentMatch(matches: AgentConfig[]): { agent?: AgentConfig; error?: string } {
	const distinctNames = [...new Set(matches.map((agent) => agent.name))];
	if (distinctNames.length === 1) {
		const sourceRank = new Map<AgentConfig["source"], number>([["builtin", 0], ["package", 1], ["user", 2], ["project", 3], ["runtime", 4]]);
		const agent = [...matches].sort((a, b) => (sourceRank.get(b.source) ?? 0) - (sourceRank.get(a.source) ?? 0))[0];
		return agent ? { agent } : {};
	}
	return {};
}
// #endregion upstream:src/agents/agents.ts:731-739

// #region upstream:src/agents/agents.ts:741-767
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
// #endregion upstream:src/agents/agents.ts:741-767

// #region upstream:src/shared/edit-distance.ts:1-15
export function editDistance(left: string, right: string): number {
	const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
	for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
		let diagonal = previous[0]!;
		previous[0] = leftIndex;
		for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
			const above = previous[rightIndex]!;
			previous[rightIndex] = left[leftIndex - 1] === right[rightIndex - 1]
				? diagonal
				: Math.min(diagonal, above, previous[rightIndex - 1]!) + 1;
			diagonal = above;
		}
	}
	return previous[right.length]!;
}
// #endregion upstream:src/shared/edit-distance.ts:1-15

// #region upstream:src/shared/edit-distance.ts:17-24
export function hasSingleAdjacentTransposition(left: string, right: string): boolean {
	if (left.length !== right.length) return false;
	const mismatch = [...left].findIndex((character, index) => character !== right[index]);
	return mismatch >= 0
		&& left[mismatch] === right[mismatch + 1]
		&& left[mismatch + 1] === right[mismatch]
		&& left.slice(mismatch + 2) === right.slice(mismatch + 2);
}
// #endregion upstream:src/shared/edit-distance.ts:17-24

// #region upstream:src/shared/edit-distance.ts:26-33
/** The closest candidate that is a likely typo of `requested`, compared case-insensitively. */
export function closestMatch(requested: string, candidates: Iterable<string>): string | undefined {
	const lower = requested.toLowerCase();
	return [...candidates]
		.map((candidate) => ({ candidate, distance: editDistance(lower, candidate.toLowerCase()) }))
		.filter(({ candidate, distance }) => distance <= Math.max(1, Math.floor(candidate.length / 4)) || hasSingleAdjacentTransposition(lower, candidate.toLowerCase()))
		.sort((left, right) => left.distance - right.distance || left.candidate.localeCompare(right.candidate))[0]?.candidate;
}
// #endregion upstream:src/shared/edit-distance.ts:26-33
