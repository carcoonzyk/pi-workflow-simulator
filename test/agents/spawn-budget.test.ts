import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MAX_SUBAGENT_SPAWNS_PER_RUN,
  MAX_SPAWN_BUDGET_SOURCE,
  describeSpawnBudget,
  normalizeMaxSubagentSpawnsPerRun,
  resolveMaxSubagentSpawnsPerRun,
} from "../../src/agents/spawn-budget.ts";

test("the default matches the upstream constant and is documented with its origin", () => {
  assert.equal(DEFAULT_MAX_SUBAGENT_SPAWNS_PER_RUN, 64);
  assert.match(MAX_SPAWN_BUDGET_SOURCE, /pi-subagents v0\.82\.0 d85cc77024c745df19a84ed5b676ae2327331091/u);
  assert.match(MAX_SPAWN_BUDGET_SOURCE, /src\/shared\/types\.ts:3071/u);
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: {} }), 64);
  assert.equal(describeSpawnBudget({ env: {} }).source, "default");
});

test("PI_SUBAGENT_MAX_SPAWNS_PER_RUN wins over the configured value, as upstream resolves it", () => {
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: { PI_SUBAGENT_MAX_SPAWNS_PER_RUN: "7" }, configured: 12 }), 7);
  assert.deepEqual(describeSpawnBudget({ env: { PI_SUBAGENT_MAX_SPAWNS_PER_RUN: "7" }, configured: 12 }), {
    limit: 7,
    source: "env",
  });
});

test("an unusable value falls through instead of silently clamping", () => {
  const cases: Array<[string | undefined, number | undefined, number, string]> = [
    ["0", 12, 12, "configured"],
    ["-3", 12, 12, "configured"],
    ["abc", 12, 12, "configured"],
    ["1.5", undefined, 64, "default"],
    [undefined, 0, 64, "default"],
    [undefined, 12, 12, "configured"],
  ];
  for (const [rawEnv, configured, expected, source] of cases) {
    const env = rawEnv === undefined ? {} : { PI_SUBAGENT_MAX_SPAWNS_PER_RUN: rawEnv };
    const options = { env, ...(configured === undefined ? {} : { configured }) };
    assert.equal(resolveMaxSubagentSpawnsPerRun(options), expected, `env=${String(rawEnv)}`);
    assert.equal(describeSpawnBudget(options).source, source);
  }
});

test("normalize mirrors upstream coercion: numeric strings in, junk out", () => {
  assert.equal(normalizeMaxSubagentSpawnsPerRun(1), 1);
  assert.equal(normalizeMaxSubagentSpawnsPerRun(64), 64);
  assert.equal(normalizeMaxSubagentSpawnsPerRun("8"), 8, "upstream Number()-coerces the env string");
  assert.equal(normalizeMaxSubagentSpawnsPerRun(" 7 "), 7);
  for (const value of [0, -1, 1.5, Number.NaN, "abc", "", "0", "-3", null, undefined, {}]) {
    assert.equal(normalizeMaxSubagentSpawnsPerRun(value), undefined, JSON.stringify(value) ?? String(value));
  }
});
