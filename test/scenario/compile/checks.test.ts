import test from "node:test";
import assert from "node:assert/strict";
import { AssertionError } from "node:assert";
import type { CheckContext } from "../../../src/contracts/scenario.ts";
import type { JsonScenarioCheck } from "../../../src/scenario/json/types.ts";
import { checkParamsOf, compileJsonChecks } from "../../../src/scenario/compile/checks.ts";
import { countCheck, passCheck } from "./fixtures.ts";
import { issueCodes, issuePointers } from "./outcomes.ts";

const CONTEXT: CheckContext = {
  result: { outcome: "completed", value: { verdict: "PASS" } },
  calls: [],
};

function compiled(checks: readonly JsonScenarioCheck[]) {
  const outcome = compileJsonChecks(checks);
  if (!outcome.ok) assert.fail(`these checks must compile: ${JSON.stringify(outcome.issues)}`);
  return outcome.compiled;
}

function refusal(checks: readonly JsonScenarioCheck[]) {
  const outcome = compileJsonChecks(checks);
  if (outcome.ok) assert.fail("these checks must be refused");
  return outcome.issues;
}

test("compiled checks keep authored order and their predicate identity", () => {
  const result = compiled([passCheck(), countCheck()]);
  assert.deepEqual(Object.keys(result.checks), ["verdict-is-pass", "launch-once"]);
  assert.deepEqual(result.identities, [
    { name: "verdict-is-pass", predicate: "result.field@1" },
    { name: "launch-once", predicate: "launch.count@1" },
  ]);
});

test("a passing predicate returns and a failing one throws AssertionError", () => {
  const result = compiled([passCheck()]);
  const check = result.checks["verdict-is-pass"];
  assert.ok(check, "the check keeps its authored name");
  assert.equal(check(CONTEXT), undefined, "a satisfied invariant is not an exception");

  const failing: CheckContext = {
    result: { outcome: "completed", value: { verdict: "FAIL" } },
    calls: [],
  };
  assert.throws(
    () => check(failing),
    (error: unknown) => {
      assert.ok(error instanceof AssertionError, `a violated invariant is an AssertionError, saw ${String(error)}`);
      assert.match(error.message, /verdict-is-pass/u, "the record names the check");
      assert.match(error.message, /\/verdict/u, "the record names the field the assertion read");
      return true;
    },
  );
});

test("an unknown predicate is refused before any evidence is read", () => {
  const issues = refusal([{ name: "stale-name", predicate: "no-failed-call" }]);
  assert.deepEqual(issueCodes(issues), ["invalid-value"]);
  assert.deepEqual(issuePointers(issues), ["/checks/0/predicate"]);
  assert.match(issues[0]?.message ?? "", /\[unknown-predicate\]/u, "the registry's own classification stays visible");
  assert.match(issues[0]?.message ?? "", /no-failed-call/u, "the refusal echoes the predicate the scenario wrote");
});

test("an unknown version is refused as an unknown version, not as an unknown name", () => {
  const issues = refusal([{ name: "counted", predicate: "launch.count@2" }]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.code, "invalid-value");
  assert.equal(issues[0]?.pointer, "/checks/0/predicate");
  assert.match(issues[0]?.message ?? "", /\[unknown-version\]/u);
});

test("invalid params are refused at the params pointer, not at the check pointer", () => {
  const issues = refusal([
    { name: "bad-count", predicate: "launch.count@1", with: { key: "a", expected: "1" } },
  ]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.code, "invalid-value");
  assert.equal(issues[0]?.pointer, "/checks/0/with/expected");
  assert.match(issues[0]?.message ?? "", /\[invalid-params\]/u);
});

test("an omitted with block means no params, not any params", () => {
  assert.deepEqual(checkParamsOf({ name: "x", predicate: "launch.count@1" }), {});
  const params = { key: "a", expected: 1 };
  assert.equal(checkParamsOf({ name: "x", predicate: "launch.count@1", with: params }), params);

  const issues = refusal([{ name: "no-params", predicate: "launch.count@1" }]);
  assert.deepEqual(
    issuePointers(issues).sort(),
    ["/checks/0/with/expected", "/checks/0/with/key"],
    "an absent with block is refused for every required param it does not supply",
  );
  for (const issue of issues) assert.match(issue.message, /\[invalid-params\]/u);
});

test("two checks sharing a name are refused: a check record must be addressable", () => {
  const issues = refusal([passCheck("same"), countCheck("same")]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.code, "duplicate-check-name");
  assert.equal(issues[0]?.pointer, "/checks/1/name");
});
