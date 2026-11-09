import test from "node:test";
import assert from "node:assert/strict";
import { agentConfigsOf, discoverAgentCatalog } from "../../src/agents/catalog.ts";
import { resolveAgentName } from "../../src/vendor/pi-subagents/agent-names.ts";
import { makeAgentFixture } from "./fixtures.ts";

/**
 * Characterization guard for the alias canonicalization step.
 *
 * Upstream normalizes a parsed alias list before it reaches name resolution
 * (agents.ts:725-729 for v0.82.0): trim, drop blanks, dedupe, and drop the
 * agent's own name. That step decides whether a launch name resolves at all, so
 * it is asserted at the catalog boundary rather than against whatever module
 * happens to implement it. Behaviour must not change when the implementation
 * moves (lane A2, pi-workflow-simulator#12).
 */
test("alias lists are canonicalized the way upstream does before resolution", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("oracle.md", [
      ["name", "oracle"],
      ["description", "Decision consistency oracle"],
      ["aliases", "advisor, , advisor, oracle"],
    ]);

    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });
    assert.equal(catalog.ok, true, catalog.diagnostics.map((diagnostic) => diagnostic.error).join("; "));
    assert.deepEqual(
      catalog.agents[0]?.aliases,
      ["advisor"],
      "blank entries, duplicates and the agent's own name are dropped",
    );

    const configs = agentConfigsOf(catalog.agents);
    assert.equal(resolveAgentName("advisor", configs).agent?.name, "oracle");
    assert.equal(resolveAgentName("oracle", configs).agent?.name, "oracle");
    assert.equal(resolveAgentName("", configs).agent, undefined, "a blank alias must never resolve a launch name");
  } finally {
    fixture.dispose();
  }
});
