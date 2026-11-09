import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  AgentCatalogError,
  assertAgentCatalogUsable,
  discoverAgentCatalog,
} from "../../src/agents/catalog.ts";
import { makeAgentFixture } from "./fixtures.ts";

const ORACLE = [
  ["name", "oracle"],
  ["description", "Decision consistency oracle"],
  ["aliases", "- advisor"],
] as const;
const SCOUT = [
  ["name", "scout"],
  ["description", "Recon specialist"],
] as const;

test("a user definition directory is discovered with scope both and full provenance", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("oracle.md", ORACLE);
    fixture.writeUserAgent("scout.md", SCOUT);

    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.equal(catalog.scope, "both");
    assert.equal(catalog.cwd, fixture.cwd);
    assert.deepEqual(catalog.agents.map((agent) => agent.name), ["oracle", "scout"]);
    assert.deepEqual(catalog.agents[0]?.aliases, ["advisor"]);
    assert.equal(catalog.agents[0]?.source, "user");
    assert.equal(catalog.agents[0]?.localName, "oracle");
    assert.equal(catalog.ok, true);
    assert.deepEqual(catalog.diagnostics, []);
    const userDirectory = catalog.directories.find((directory) => directory.source === "user");
    assert.equal(userDirectory?.state, "candidates");
    assert.equal(userDirectory?.candidateCount, 2);
    assert.equal(
      catalog.directories.some((directory) => directory.source === "builtin"),
      false,
      "the builtin dir must not be read without PI_WORKFLOW_SIMULATOR_BUILTIN_AGENTS_DIR",
    );
  } finally {
    fixture.dispose();
  }
});

test("a project definition found from cwd shadows the user definition of the same name", () => {
  const fixture = makeAgentFixture({ project: true });
  try {
    fixture.writeUserAgent("oracle.md", ORACLE);
    const projectPath = fixture.writeProjectAgent("oracle.md", [
      ["name", "oracle"],
      ["description", "Project-local oracle"],
    ]);

    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.equal(catalog.definitions.length, 1);
    assert.equal(catalog.agents[0]?.source, "project");
    assert.equal(catalog.agents[0]?.path, projectPath);
    const projectDirectories = catalog.directories.filter((directory) => directory.source === "project");
    assert.deepEqual(
      projectDirectories.map((directory) => [directory.path, directory.state]),
      [
        [join(fixture.root, "work", "project", ".agents"), "absent"],
        [join(fixture.root, "work", "project", ".pi", "agents"), "candidates"],
      ],
    );
  } finally {
    fixture.dispose();
  }
});

test("missing definition directories are reported absent instead of failing discovery", () => {
  const fixture = makeAgentFixture({ userAgentsDir: false });
  try {
    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.deepEqual(catalog.agents, []);
    assert.equal(catalog.ok, true);
    assert.deepEqual(
      catalog.directories.map((directory) => [directory.source, directory.state]),
      [
        ["user", "absent"],
        ["user", "absent"],
      ],
    );
  } finally {
    fixture.dispose();
  }
});

test("a corrupt frontmatter block is a diagnostic and makes the catalog unusable", () => {
  const fixture = makeAgentFixture();
  try {
    const path = fixture.writeFile(fixture.userAgentsDir, "broken.md", "name: broken\ndescription: no delimiters\n");

    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.equal(catalog.ok, false);
    assert.equal(catalog.diagnostics.length, 1);
    assert.equal(catalog.diagnostics[0]?.path, path);
    assert.match(catalog.diagnostics[0]?.error ?? "", /missing the leading '---' frontmatter block/u);
    assert.deepEqual(catalog.agents, []);
    assert.throws(
      () => assertAgentCatalogUsable(catalog),
      (error: unknown) => error instanceof AgentCatalogError && error.message.includes(path),
    );
  } finally {
    fixture.dispose();
  }
});

test("a definition without name or description is a diagnostic, never a silent skip", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("nameless.md", [["description", "No name field"]]);
    fixture.writeUserAgent("nodesc.md", [["name", "nodesc"]]);

    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.deepEqual(
      catalog.diagnostics.map((diagnostic) => diagnostic.error).sort(),
      ["missing required frontmatter field 'description'", "missing required frontmatter field 'name'"],
    );
    assert.equal(catalog.ok, false);
    assert.equal(catalog.diagnostics.find((diagnostic) => diagnostic.error.includes("description"))?.name, "nodesc");
  } finally {
    fixture.dispose();
  }
});

test("disabled definitions leave the launchable set and are named separately", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("ghost.md", [["name", "ghost"], ["description", "Disabled agent"], ["disabled", "true"]]);
    fixture.writeUserAgent("oracle.md", ORACLE);

    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.deepEqual(catalog.agents.map((agent) => agent.name), ["oracle"]);
    assert.deepEqual(catalog.disabledAgents, ["ghost"]);
    assert.deepEqual(catalog.definitions.map((definition) => definition.name), ["ghost", "oracle"]);
    assert.equal(catalog.definitions[0]?.disabled, true);
  } finally {
    fixture.dispose();
  }
});

test("an unparseable disabled value fails loudly instead of defaulting to enabled", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("ghost.md", [["name", "ghost"], ["description", "Bad flag"], ["disable", "yes"]]);

    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.equal(catalog.ok, false);
    assert.match(catalog.diagnostics[0]?.error ?? "", /invalid 'disable' frontmatter/u);
  } finally {
    fixture.dispose();
  }
});

test("the builtin set is read only when PI_WORKFLOW_SIMULATOR_BUILTIN_AGENTS_DIR is explicit", () => {
  const fixture = makeAgentFixture();
  try {
    const builtinDir = join(fixture.root, "pinned-builtin");
    fixture.writeFile(builtinDir, "researcher.md", "---\nname: researcher\ndescription: Pinned builtin\n---\n\nbody\n");
    const env = { PI_WORKFLOW_SIMULATOR_BUILTIN_AGENTS_DIR: builtinDir };

    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env, homeDir: fixture.homeDir });

    assert.deepEqual(catalog.agents.map((agent) => [agent.name, agent.source]), [["researcher", "builtin"]]);
    assert.equal(catalog.directories[0]?.source, "builtin");
    assert.equal(catalog.directories[0]?.path, builtinDir);
  } finally {
    fixture.dispose();
  }
});

test("a user directory that disappears between scans does not resurrect stale agents", () => {
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("oracle.md", ORACLE);
    const first = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });
    rmSync(fixture.userAgentsDir, { recursive: true, force: true });
    const second = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });

    assert.deepEqual(first.agents.map((agent) => agent.name), ["oracle"]);
    assert.deepEqual(second.agents, []);
    assert.notEqual(first.digest, second.digest);
  } finally {
    fixture.dispose();
  }
});
