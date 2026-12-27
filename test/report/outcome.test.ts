import test from "node:test";
import assert from "node:assert/strict";
import { SIMULATION_VERDICTS, type SimulationVerdict } from "../../src/contracts/verdict.ts";
import { describeOutcome, usageOutcome, type SimulationExitCode, type SimulationOutcome } from "../../src/report/index.ts";
import { SIMULATION_OUTCOME_CATEGORIES, categoryForVerdict, exitCodeFor, type SimulationOutcomeCategory } from "../../src/report/outcome.ts";

/**
 * The outcome table (pi-workflow-simulator#20 item 2, design #7 section 4).
 *
 * Three facts are pinned here, because all three used to be implicit:
 *
 * 1. the seven categories and their exit codes - the whole table, not the four rows
 *    some CLI fixture happened to exercise;
 * 2. every verdict x expectation combination, including the one #20 names
 *    explicitly: a scenario that *expects* a VIOLATION and gets it is a precise
 *    reproduction, so it is `expectation-matched` and exit 0, never exit 1;
 * 3. a value outside the contract is refused instead of being mapped onto whatever
 *    branch the `if` chain falls through to.
 */
const EXIT_TABLE: readonly (readonly [SimulationOutcomeCategory, SimulationExitCode])[] = [
  ["expectation-matched", 0],
  ["expectation-unmatched", 1],
  ["usage-error", 2],
  ["preflight-refused", 2],
  ["unsupported", 3],
  ["simulation-error", 4],
  ["report-failed", 4],
];

test("the seven categories carry the exit codes of design #7 section 4", () => {
  assert.deepEqual(
    [...SIMULATION_OUTCOME_CATEGORIES],
    EXIT_TABLE.map(([category]) => category),
    "the category list is this table: no member is missing, extra or reordered",
  );
  assert.deepEqual(
    EXIT_TABLE.map(([category]) => exitCodeFor(category)),
    EXIT_TABLE.map(([, code]) => code),
    "each category maps to its row",
  );
  for (const [category, code] of EXIT_TABLE) {
    assert.equal(exitCodeFor(category), code, category);
  }
});

test("every verdict and expectation combination maps to exactly one category", () => {
  const table: readonly (readonly [SimulationVerdict, boolean, SimulationOutcomeCategory])[] = [
    ["SIMULATION_ERROR", true, "simulation-error"],
    ["SIMULATION_ERROR", false, "simulation-error"],
    ["UNSUPPORTED", true, "unsupported"],
    ["UNSUPPORTED", false, "unsupported"],
    ["VIOLATION", false, "expectation-unmatched"],
    ["VIOLATION", true, "expectation-matched"],
    ["PASS", true, "expectation-matched"],
    ["PASS", false, "expectation-unmatched"],
  ];
  assert.equal(table.length, SIMULATION_VERDICTS.length * 2, "four verdicts x two expectation outcomes: the table is total");
  for (const [verdict, matched, expected] of table) {
    assert.equal(categoryForVerdict(verdict, matched), expected, verdict + " with expectationMatched=" + String(matched));
  }
});

test("a precise reproduction of a known defect is a matched expectation, not a failure", () => {
  // pi-workflow-simulator#20 item 2, the row #7 section 4 spells out: a defective
  // target reproduced exactly is evidence, so it exits 0 even though the verdict
  // says VIOLATION.
  const category = categoryForVerdict("VIOLATION", true);
  assert.equal(category, "expectation-matched");
  assert.equal(exitCodeFor(category), 0);
});

test("a value outside the contract is refused instead of silently mapped", () => {
  assert.throws(
    () => categoryForVerdict("MAYBE" as SimulationVerdict, true),
    (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.match(error.message, /unknown simulation verdict/u);
      return true;
    },
    "an unknown verdict must not fall through to an expectation branch",
  );
  assert.throws(
    () => exitCodeFor("passed" as SimulationOutcomeCategory),
    (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.match(error.message, /unknown outcome category/u);
      return true;
    },
    "an unknown category must not become an undefined exit code",
  );
});

/** A minimal outcome for one category, so the description switch is driven by data. */
function outcomeOf(category: SimulationOutcomeCategory): SimulationOutcome {
  const verdict: SimulationVerdict | null =
    category === "unsupported" ? "UNSUPPORTED" : category === "simulation-error" ? "SIMULATION_ERROR" : null;
  return {
    outcomeCategory: category,
    exitCode: exitCodeFor(category),
    verdict,
    expectationMatched: null,
    scenarioIdentity: null,
    issues: [],
    artifacts: null,
    failedChecks: [],
    faultCodes: [],
    checks: { passed: 0, failed: 0, error: 0 },
    calls: 0,
    message: "DETAIL_SENTINEL",
  };
}

test("every category has its own human line", () => {
  const lines = SIMULATION_OUTCOME_CATEGORIES.map((category) => describeOutcome(outcomeOf(category)));
  assert.equal(new Set(lines).size, SIMULATION_OUTCOME_CATEGORIES.length, "a missing branch would duplicate another category's line");
  for (const [index, category] of SIMULATION_OUTCOME_CATEGORIES.entries()) {
    const line = lines[index] ?? "";
    assert.ok(line.length > 0, category);
    assert.ok(
      line.includes(category) || line.includes("exit " + String(exitCodeFor(category))),
      category + " must be named in its line: " + line,
    );
  }
});

test("a usage error is a real outcome, not an unreachable enum member", () => {
  // pi-workflow-simulator#20 item 2 / P2-1: `usage-error` is in the category list,
  // so a caller must be able to receive it with the values design #7 assigns.
  const outcome = usageOutcome("unknown command \"simulate\"");
  assert.equal(outcome.outcomeCategory, "usage-error");
  assert.equal(outcome.exitCode, 2, "a usage error shares the preflight refusal's exit code");
  assert.equal(outcome.verdict, null);
  assert.equal(outcome.expectationMatched, null);
  assert.equal(outcome.artifacts, null, "nothing ran, so nothing was written");
  assert.equal(Object.hasOwn(outcome, "scenarioPath"), false, "the retired duplicate is gone, not nulled");
  assert.deepEqual(outcome.failedChecks, []);
  assert.deepEqual(outcome.faultCodes, []);
  assert.deepEqual(outcome.checks, { passed: 0, failed: 0, error: 0 });
  assert.equal(outcome.calls, 0);
  assert.equal(outcome.message, "unknown command \"simulate\"");
  assert.match(describeOutcome(outcome), /usage error \(exit 2\): unknown command/u);
});
