import test from "node:test";
import assert from "node:assert/strict";
import { createAgentNameError } from "../../src/agents/name-error.ts";
import {
  agentConfigsOf,
  discoverAgentCatalog,
  discoveryDiagnosticsOf,
} from "../../src/agents/catalog.ts";
import type { AgentConfig } from "../../src/vendor/pi-subagents/agent-names.ts";
import { makeAgentFixture } from "./fixtures.ts";

function config(overrides: Partial<AgentConfig> & Pick<AgentConfig, "name">): AgentConfig {
  return { localName: overrides.name, description: `${overrides.name} agent`, source: "user", ...overrides };
}

test("a canonical name, a localName and an alias all resolve to no error", () => {
  const agents = [
    config({ name: "oracle", aliases: ["advisor"] }),
    config({ name: "alpha.worker", localName: "worker", source: "project" }),
  ];
  const agentNameError = createAgentNameError({ agents });

  assert.equal(agentNameError("oracle"), undefined);
  assert.equal(agentNameError("advisor"), undefined, "alias must resolve like the host does");
  assert.equal(agentNameError("worker"), undefined, "localName must resolve like the host does");
  assert.equal(agentNameError("  oracle  "), undefined, "upstream trims the requested name");
});

test("two definitions sharing a localName are an ambiguity error naming both runtime names", () => {
  const agentNameError = createAgentNameError({
    agents: [config({ name: "alpha.x", localName: "x" }), config({ name: "beta.x", localName: "x" })],
  });

  assert.equal(agentNameError("x"), "Ambiguous local agent name 'x': alpha.x, beta.x");
});

test("two definitions sharing an alias are an ambiguity error naming both agents", () => {
  const agentNameError = createAgentNameError({
    agents: [config({ name: "alpha", aliases: ["shared"] }), config({ name: "beta", aliases: ["shared"] })],
  });

  assert.equal(agentNameError("shared"), "Ambiguous agent alias 'shared': alpha, beta");
});

test("a disabled name reports the upstream wording and is never suggested", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("ghost.md", [["name", "ghost"], ["description", "Disabled"], ["disabled", "true"]]);
    fixture.writeUserAgent("oracle.md", [["name", "oracle"], ["description", "Oracle"]]);
    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });
    const agentNameError = createAgentNameError({
      agents: agentConfigsOf(catalog.agents),
      disabledAgents: catalog.disabledAgents,
      diagnostics: discoveryDiagnosticsOf(catalog),
    });

    const first = agentNameError("ghost") ?? "";
    assert.ok(first.startsWith("Agent 'ghost' is disabled by a settings override."), first);
    assert.match(first, /Available agents:/u);
  } finally {
    fixture.dispose();
  }
});

test("an unknown name suggests the closest agent and lists the set only once", () => {
  const agentNameError = createAgentNameError({
    agents: [config({ name: "oracle", aliases: ["advisor"] }), config({ name: "scout", description: "Recon" })],
  });

  const first = agentNameError("oracl") ?? "";
  assert.ok(first.startsWith("Unknown agent 'oracl'. Did you mean 'oracle'?"), first);
  assert.match(first, /Available agents:\n- oracle \(user\) — oracle agent\n- scout \(user\) — Recon/u);

  const second = agentNameError("nosuchagent") ?? "";
  assert.equal(second.includes("Available agents:"), false, "the list is emitted once, like the host closure");
});

test("an empty catalog still answers with an explicit empty list", () => {
  const agentNameError = createAgentNameError({ agents: [] });

  assert.equal(agentNameError("anything"), "Unknown agent 'anything'. Available agents:\n- (none)");
});

test("a broken definition blocks the name a lower-priority builtin would satisfy", () => {
  const fixture = makeAgentFixture();
  try {
    // A definition whose name parses but whose body is invalid: upstream records
    // the name with the diagnostic, so the name is refused instead of falling back.
    fixture.writeUserAgent("delegate.md", [["name", "delegate"], ["description", "broken flag"], ["disabled", "yes"]]);
    const builtinDir = `${fixture.root}/pinned-builtin`;
    fixture.writeFile(builtinDir, "delegate.md", "---\nname: delegate\ndescription: Builtin delegate\n---\n\nbody\n");
    const env = { PI_WORKFLOW_SIMULATOR_BUILTIN_AGENTS_DIR: builtinDir };
    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env, homeDir: fixture.homeDir });
    assert.deepEqual(catalog.agents.map((agent) => agent.name), ["delegate"], "builtin survives the broken user file");

    const agentNameError = createAgentNameError({
      agents: agentConfigsOf(catalog.agents),
      disabledAgents: catalog.disabledAgents,
      diagnostics: discoveryDiagnosticsOf(catalog),
    });

    const message = agentNameError("delegate") ?? "";
    assert.match(message, /^Agent 'delegate' has invalid configuration: agent 'delegate' has invalid 'disabled' frontmatter/u);
  } finally {
    fixture.dispose();
  }
});

test("a name resolved only through an alias still reports no error", () => {
  const agents = [config({ name: "oracle", aliases: ["advisor"] })];
  const agentNameError = createAgentNameError({ agents });

  // The validator only needs "no error"; A3 canonicalises with resolveAgentName.
  assert.equal(agentNameError("advisor"), undefined);
});
