import test from "node:test";
import assert from "node:assert/strict";
import { validatePreflightResult } from "../../src/contracts/preflight.ts";
import { buildPreflight, NotImplementedError } from "../../src/preflight/build-preflight.ts";
import { validPreflight } from "./fixtures.ts";

test("accepts a complete ok preflight", () => {
  const result = validatePreflightResult(validPreflight());
  assert.deepEqual(result.problems, []);
  assert.equal(result.valid, true);
});

test("rejects status ok carrying recorded errors", () => {
  const contradictory = {
    ...validPreflight(),
    errors: [{ kind: "target", message: "target digest mismatch" }],
  };
  const result = validatePreflightResult(contradictory);
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "status" && problem.message.includes('cannot be "ok"')));
});

test("rejects status failed without naming any error", () => {
  const result = validatePreflightResult({ ...validPreflight(), status: "failed" });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "status" && problem.message.includes('"failed"')));
});

test("rejects an ok preflight whose validation evidence is not clean", () => {
  const result = validatePreflightResult({
    ...validPreflight(),
    validation: { ok: false, errors: [{ message: "unknown agent 'scout'", kind: "agent" }], warnings: [] },
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path.startsWith("validation")));
});

test("rejects a spawn budget whose required minimum exceeds the limit", () => {
  const result = validatePreflightResult({ ...validPreflight(), spawnBudget: { limit: 1, required: 3 } });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.path === "spawnBudget"));
});

test("rejects abbreviated commits and non-digest identities", () => {
  const result = validatePreflightResult({
    ...validPreflight(),
    agentsDigest: "not-a-digest",
    compatibilitySource: { project: "pi-subagents", version: "0.82.0", commit: "d85cc770", license: "MIT" },
  });
  assert.equal(result.valid, false);
  assert.deepEqual(
    result.problems.map((problem) => problem.path).sort(),
    ["agentsDigest", "compatibilitySource.commit"],
  );
});

test("rejects duplicate resolved agent names", () => {
  const result = validatePreflightResult({
    ...validPreflight(),
    agents: [
      { name: "worker", source: "project", path: null },
      { name: "worker", source: "user", path: null },
    ],
  });
  assert.equal(result.valid, false);
  assert.ok(result.problems.some((problem) => problem.message === "duplicate resolved agent name"));
});

test("buildPreflight refuses until A3 implements it", () => {
  assert.throws(() => buildPreflight(), NotImplementedError);
  assert.throws(() => buildPreflight(), /pi-workflow-simulator#14/);
});
