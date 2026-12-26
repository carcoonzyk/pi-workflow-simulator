import test from "node:test";
import assert from "node:assert/strict";
import { agentsDigest, type AgentDigestEntry } from "../../src/agents/digest.ts";
import { discoverAgentCatalog } from "../../src/agents/catalog.ts";
import { makeAgentFixture } from "./fixtures.ts";

const BASE: readonly AgentDigestEntry[] = [
  { name: "oracle", localName: "oracle", aliases: ["advisor"], source: "user", scope: "both" },
  { name: "scout", localName: "scout", aliases: [], source: "user", scope: "both" },
];

test("the digest is a lowercase sha256 hex string", () => {
  assert.match(agentsDigest(BASE), /^[0-9a-f]{64}$/u);
});

test("the digest is stable across calls and independent of input order", () => {
  const first = agentsDigest(BASE);
  const second = agentsDigest([...BASE].reverse());

  assert.equal(first, agentsDigest(BASE));
  assert.equal(first, second, "ordering must not be part of the identity");
});

test("the digest covers every resolution field plus the disabled flag", () => {
  const variants: readonly AgentDigestEntry[][] = [
    [{ ...BASE[0]!, name: "oracle2" }, BASE[1]!],
    [{ ...BASE[0]!, localName: "oracle-local" }, BASE[1]!],
    [{ ...BASE[0]!, aliases: ["advisor", "sage"] }, BASE[1]!],
    [{ ...BASE[0]!, source: "project" }, BASE[1]!],
    [{ ...BASE[0]!, scope: "user" }, BASE[1]!],
    [{ ...BASE[0]!, disabled: true }, BASE[1]!],
  ];
  const baseline = agentsDigest(BASE);
  for (const variant of variants) {
    assert.notEqual(agentsDigest(variant), baseline, JSON.stringify(variant));
  }
});

test("repeated discovery in one environment produces the same digest", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("oracle.md", [["name", "oracle"], ["description", "Oracle"], ["aliases", "- advisor"]]);
    fixture.writeUserAgent("scout.md", [["name", "scout"], ["description", "Recon"]]);

    const first = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });
    const second = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.equal(first.digest, second.digest);
    assert.equal(first.digest, agentsDigest(first.definitions));
  } finally {
    fixture.dispose();
  }
});

test("the digest follows the definitions and not the file creation order", () => {
  const a = makeAgentFixture();
  const b = makeAgentFixture();
  try {
    a.writeUserAgent("oracle.md", [["name", "oracle"], ["description", "Oracle"]]);
    a.writeUserAgent("scout.md", [["name", "scout"], ["description", "Recon"]]);
    b.writeUserAgent("scout.md", [["name", "scout"], ["description", "Recon"]]);
    b.writeUserAgent("oracle.md", [["name", "oracle"], ["description", "Oracle"]]);

    const left = discoverAgentCatalog({ cwd: a.cwd, env: a.env, homeDir: a.homeDir });
    const right = discoverAgentCatalog({ cwd: b.cwd, env: b.env, homeDir: b.homeDir });
    assert.equal(left.digest, right.digest);
  } finally {
    a.dispose();
    b.dispose();
  }
});

test("disabling a definition changes the digest even though it leaves the launchable set", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("ghost.md", [["name", "ghost"], ["description", "Ghost"]]);
    const enabled = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    fixture.writeUserAgent("ghost.md", [["name", "ghost"], ["description", "Ghost"], ["disabled", "true"]]);
    const disabled = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.deepEqual(enabled.agents.map((agent) => agent.name), ["ghost"]);
    assert.deepEqual(disabled.agents, []);
    assert.notEqual(enabled.digest, disabled.digest, "a disabled name must not digest like an enabled one");
  } finally {
    fixture.dispose();
  }
});
