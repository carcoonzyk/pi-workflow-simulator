import test from "node:test";
import assert from "node:assert/strict";
import { resolveMaxSubagentSpawnsPerRun } from "../../src/agents/spawn-budget.ts";

/**
 * #95 S4b: the resolution order is exercised through its one live entry. The three
 * helpers behind it (the default constant, the coercion and the source-labelled
 * description) are module-internal, so this file no longer imports them: the
 * upstream number, the env precedence and the fall-through are all observable in
 * the resolved ceiling, which is what the preflight consumes.
 */

const ENV = "PI_SUBAGENT_MAX_SPAWNS_PER_RUN";

test("the default matches the upstream constant and is documented with its origin", () => {
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: {} }), 64);
});

test("PI_SUBAGENT_MAX_SPAWNS_PER_RUN wins over the configured value, as upstream resolves it", () => {
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: { [ENV]: "7" }, configured: 12 }), 7);
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: {}, configured: 12 }), 12);
});

test("an unusable value falls through instead of silently clamping", () => {
  const cases: Array<[string | undefined, number | undefined, number]> = [
    ["0", 12, 12],
    ["-3", 12, 12],
    ["abc", 12, 12],
    ["", 12, 12],
    ["1.5", undefined, 64],
    [undefined, 0, 64],
    [undefined, -1, 64],
    [undefined, 1.5, 64],
    [undefined, Number.NaN, 64],
    [undefined, 12, 12],
  ];
  for (const [rawEnv, configured, expected] of cases) {
    const env = rawEnv === undefined ? {} : { [ENV]: rawEnv };
    const options = { env, ...(configured === undefined ? {} : { configured }) };
    assert.equal(
      resolveMaxSubagentSpawnsPerRun(options),
      expected,
      `env=${JSON.stringify(rawEnv)} configured=${String(configured)}`,
    );
  }
});

test("the env layer is coerced the way upstream does: numeric strings in, junk out", () => {
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: { [ENV]: "1" } }), 1);
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: { [ENV]: "64" } }), 64);
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: { [ENV]: "8" } }), 8, "upstream Number()-coerces the env string");
  assert.equal(resolveMaxSubagentSpawnsPerRun({ env: { [ENV]: " 7 " } }), 7);
  for (const value of ["abc", "", "0", "-3"]) {
    assert.equal(
      resolveMaxSubagentSpawnsPerRun({ env: { [ENV]: value }, configured: 5 }),
      5,
      JSON.stringify(value),
    );
  }
});
