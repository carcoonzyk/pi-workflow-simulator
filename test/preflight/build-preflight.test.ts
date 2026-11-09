import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { validatePreflightResult, type CompatibilitySource } from "../../src/contracts/preflight.ts";
import { discoverAgentCatalog } from "../../src/agents/index.ts";
import { COMPATIBILITY_SOURCE } from "../../src/preflight/compatibility.ts";
import {
  assertPreflightOk,
  buildPreflight,
  PreflightRefusedError,
  type BuildPreflightInput,
} from "../../src/preflight/index.ts";
import { DEFAULT_SCRIPT, makePreflightFixture, type PreflightFixture } from "./fixtures.ts";

const BUDGET_ENV = "PI_SUBAGENT_MAX_SPAWNS_PER_RUN";

function withFixture(run: (fixture: PreflightFixture) => void, options?: Parameters<typeof makePreflightFixture>[0]): void {
  const fixture = makePreflightFixture(options);
  try {
    run(fixture);
  } finally {
    fixture.dispose();
  }
}

function build(fixture: PreflightFixture, overrides: Partial<BuildPreflightInput> = {}) {
  return buildPreflight({
    scenarioPath: fixture.scenarioPath,
    cwd: fixture.cwd,
    homeDir: fixture.homeDir,
    env: fixture.env,
    ...overrides,
  });
}

function failedKinds(result: ReturnType<typeof build>): readonly string[] {
  return result.errors.map((error) => error.kind);
}

test("an ok preflight assembles identity, agents, budget, args and target from one pass", () => {
  withFixture((fixture) => {
    const result = build(fixture, { scenarioModule: fixture.module() });

    assert.equal(result.status, "ok");
    assert.deepEqual(result.errors, []);
    assert.equal(result.cwd, fixture.cwd, "cwd is the explicit caller value");
    assert.equal(result.agentScope, "both");
    assert.deepEqual(result.agents, [{ name: "worker", source: "project", path: join(fixture.projectAgentsDir, "worker.md") }]);
    assert.equal(
      result.agentsDigest,
      discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir }).digest,
      "the digest is the one A2 discovery produced for this exact context",
    );
    assert.deepEqual(result.spawnBudget, { limit: 64, required: 1 });
    assert.deepEqual(result.validation, { ok: true, errors: [], warnings: [] });
    assert.deepEqual(result.args, {});
    assert.deepEqual(result.target, { path: fixture.targetPath, sha256: fixture.digest() });
    assert.deepEqual(result.scenario, { path: fixture.scenarioPath, contractVersion: 1 });
    assert.deepEqual(result.compatibilitySource, COMPATIBILITY_SOURCE);
    assert.deepEqual(validatePreflightResult(result).problems, [], "an ok preflight satisfies the A0 contract");
  });
});

test("args are normalized through the vendored normalizer, not passed through", () => {
  withFixture((fixture) => {
    const args = { round: 2, nested: { lanes: [1, 2, { deep: true }] }, note: "kept" };
    const result = build(fixture, { scenarioModule: fixture.module({ args }) });

    assert.equal(result.status, "ok");
    assert.deepEqual(result.args, args);
    assert.notEqual(result.args, args, "the normalizer hands back a normalized copy");
  });
});

test("non-JSON args fail the preflight with the args kind and never reach a simulation", () => {
  withFixture((fixture) => {
    const result = build(fixture, { scenarioModule: fixture.module({ args: { run: () => 1 } }) });

    assert.equal(result.status, "failed");
    assert.deepEqual(failedKinds(result), ["args"]);
    assert.match(result.errors[0]?.message ?? "", /workflow args/u);
    assert.throws(() => assertPreflightOk(result), PreflightRefusedError);
  });
});

test("a missing, empty or non-absolute cwd fails with its own cwd kind", () => {
  withFixture((fixture) => {
    const module = fixture.module();
    const cases: readonly (readonly [string, BuildPreflightInput, RegExp])[] = [
      ["omitted", { scenarioPath: fixture.scenarioPath, scenarioModule: module }, /cwd/u],
      ["empty", { scenarioPath: fixture.scenarioPath, cwd: "", scenarioModule: module }, /cwd/u],
      ["relative", { scenarioPath: fixture.scenarioPath, cwd: "work/project", scenarioModule: module }, /absolute/u],
      ["absent directory", { scenarioPath: fixture.scenarioPath, cwd: join(fixture.root, "gone"), scenarioModule: module }, /directory/u],
    ];
    for (const [label, input, pattern] of cases) {
      const result = buildPreflight({ homeDir: fixture.homeDir, env: fixture.env, ...input });
      assert.equal(result.status, "failed", label);
      assert.deepEqual(failedKinds(result), ["cwd"], label);
      assert.match(result.errors[0]?.message ?? "", pattern, label);
      assert.equal(result.validation.ok, false, label);
      assert.ok(result.validation.errors.length > 0, "a failed preflight always carries validation evidence");
    }
    // The shell cwd is never a fallback: the omitted case used the real process
    // cwd candidate nowhere, so the result names no cwd at all.
    assert.equal(buildPreflight({ scenarioPath: fixture.scenarioPath, scenarioModule: module }).cwd, "");
  });
});

test("a scenario that does not load fails with the scenario kind", () => {
  withFixture((fixture) => {
    const cases: readonly (readonly [string, unknown, RegExp])[] = [
      ["no module supplied", undefined, /scenario module/u],
      ["no default export", { named: fixture.definition() }, /default export/u],
      ["malformed target digest", { default: fixture.definition({ target: { path: "../fixtures/target.js", sha256: "nope" } }) }, /scenario\.target\.sha256/u],
      ["missing args", { default: { ...fixture.definition(), args: undefined } }, /scenario\.args/u],
      ["a result entry with both return and throw", { default: fixture.definition({ results: [{ when: { key: "a" }, return: { ok: true, output: "x" }, throw: { name: "Error", message: "boom" } }] }) }, /scenario\.results\[0\]/u],
      ["a throw entry that is not { name, message }", { default: fixture.definition({ results: [{ when: { key: "a" }, throw: { message: "boom" } }] }) }, /scenario\.results\[0\]\.throw\.name/u],
    ];
    for (const [label, scenarioModule, pattern] of cases) {
      const result = build(fixture, { scenarioModule });
      assert.equal(result.status, "failed", label);
      assert.deepEqual(failedKinds(result), ["scenario"], label);
      assert.match(result.errors[0]?.message ?? "", pattern, label);
    }
  });
});

test("a target whose bytes do not match the scenario digest fails with the target kind", () => {
  withFixture((fixture) => {
    const claimed = "b".repeat(64);
    const result = build(fixture, {
      scenarioModule: fixture.module({ target: { path: "../fixtures/target.js", sha256: claimed } }),
    });

    assert.equal(result.status, "failed");
    assert.deepEqual(failedKinds(result), ["target"]);
    assert.match(result.errors[0]?.message ?? "", new RegExp(claimed, "u"));
    assert.match(result.errors[0]?.message ?? "", new RegExp(fixture.digest(), "u"), "the observed digest is named too");
    assert.equal(result.target.sha256, fixture.digest(), "the reported digest is the bytes actually on disk");
  });
});

test("a target that cannot be read fails with the target kind", () => {
  withFixture((fixture) => {
    const result = build(fixture, {
      scenarioModule: fixture.module({ target: { path: "../fixtures/absent.js", sha256: fixture.digest() } }),
    });
    assert.equal(result.status, "failed");
    assert.deepEqual(failedKinds(result), ["target"]);
    assert.match(result.errors[0]?.message ?? "", /absent\.js/u);
  });
});

test("a statically named agent the catalog cannot resolve fails with the agent kind", () => {
  withFixture((fixture) => {
    const script = DEFAULT_SCRIPT.replace('"worker"', '"ghost"');
    fixture.writeTarget(script);
    const result = build(fixture, { scenarioModule: fixture.module() });

    assert.equal(result.status, "failed");
    assert.deepEqual(failedKinds(result), ["agent"]);
    assert.match(result.errors[0]?.message ?? "", /Unknown agent 'ghost'/u);
  });
});

test("an agent catalog with no launchable definition fails instead of validating nothing", () => {
  withFixture(
    (fixture) => {
      const result = build(fixture, { scenarioModule: fixture.module() });
      assert.equal(result.status, "failed");
      assert.deepEqual(failedKinds(result), ["agent"]);
      assert.match(result.errors[0]?.message ?? "", /no launchable agents/u);
    },
    { agents: [] },
  );
});

test("a definition file that cannot be parsed fails with the agent kind, naming the file", () => {
  withFixture(
    (fixture) => {
      const result = build(fixture, { scenarioModule: fixture.module() });
      assert.equal(result.status, "failed");
      assert.deepEqual(failedKinds(result), ["agent"]);
      assert.match(result.errors[0]?.message ?? "", /broken\.md/u);
    },
    { files: { "work/project/.pi/agents/broken.md": "---\nname: broken\n---\n\nNo description.\n" } },
  );
});

test("a spawn budget smaller than the static launch minimum fails with the validation kind", () => {
  withFixture((fixture) => {
    fixture.writeTarget(
      [
        'await runs.run("a", { agent: "worker", task: "one" });',
        'await runs.run("b", { agent: "worker", task: "two" });',
        'const batch = await runs.all([{ key: "c", agent: "worker", task: "three" }]);',
        "return batch.length;",
      ].join("\n"),
    );
    const result = build(fixture, {
      scenarioModule: fixture.module(),
      env: { [BUDGET_ENV]: "2" },
    });

    assert.equal(result.status, "failed");
    assert.deepEqual(result.spawnBudget, { limit: 2, required: 3 });
    assert.deepEqual(failedKinds(result), ["validation"]);
    assert.match(result.errors[0]?.message ?? "", /minimum required: 3/u);
  });
});

test("a dynamic launch keeps its upstream warning and proves no static minimum", () => {
  withFixture((fixture) => {
    fixture.writeTarget(
      [
        'const key = args.key ?? "a";',
        'const result = await runs.run(key, { agent: "worker", task: "dynamic" });',
        "return result.output;",
      ].join("\n"),
    );
    const result = build(fixture, { scenarioModule: fixture.module({ args: { key: "a" } }) });

    assert.equal(result.status, "ok");
    assert.deepEqual(result.spawnBudget, { limit: 64, required: 0 });
    assert.deepEqual(
      result.validation.warnings.map((warning) => warning.kind),
      ["dynamic-spawn-count"],
      "the static plan could not prove a count, and the warning is not swallowed",
    );
  });
});

test("a compatibility source that is not the vendored baseline fails with the source kind", () => {
  withFixture((fixture) => {
    const cases: readonly CompatibilitySource[] = [
      { ...COMPATIBILITY_SOURCE, commit: "0".repeat(40) },
      { ...COMPATIBILITY_SOURCE, version: "0.81.0" },
      { ...COMPATIBILITY_SOURCE, project: "subagent-workflows" },
      { ...COMPATIBILITY_SOURCE, license: "Apache-2.0" },
    ];
    for (const compatibilitySource of cases) {
      const result = build(fixture, { scenarioModule: fixture.module(), compatibilitySource });
      assert.equal(result.status, "failed", JSON.stringify(compatibilitySource));
      assert.deepEqual(failedKinds(result), ["source"]);
      assert.equal(result.compatibilitySource.commit, COMPATIBILITY_SOURCE.commit, "the pinned source is reported, not the claim");
    }
  });
});

test("every independent defect is reported in one failed preflight, not one per run", () => {
  withFixture((fixture) => {
    const result = build(fixture, {
      scenarioModule: fixture.module({ args: { bad: () => 1 } }),
      compatibilitySource: { ...COMPATIBILITY_SOURCE, version: "9.9.9" },
    });

    assert.equal(result.status, "failed");
    assert.deepEqual([...failedKinds(result)].sort(), ["args", "source"]);
  });
});
