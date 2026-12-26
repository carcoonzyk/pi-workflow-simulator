/**
 * Typed accessors for the A3 outcome unions.
 *
 * Each helper narrows by failing the test when the status is not the expected
 * one, so a test can never read `outcome.scenario` off a refusal and pass by
 * accident. They assert the *status* (the dynamic classification #45 section 2
 * requires), never a free-form message.
 */
import assert from "node:assert/strict";
import type { CompiledScenarioCase, ScenarioUsageIssue } from "../../../src/scenario/compile/index.ts";
import type { ScenarioCompileOutcome, ScenarioPackBuild, ScenarioPackBuildOutcome } from "../../../src/scenario/compile/types.ts";
import type { ValidationIssue } from "../../../src/scenario/json/issues.ts";
import type { PreflightError } from "../../../src/contracts/preflight.ts";
import type { RanScenarioCase, RunJsonScenarioOutcome } from "../../../src/scenario/run-json-case.ts";

export function compiledOf(outcome: ScenarioCompileOutcome): CompiledScenarioCase {
  if (outcome.status !== "compiled") {
    assert.fail(`expected a compiled case, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.scenario;
}

export function usageOf(outcome: ScenarioCompileOutcome): ScenarioUsageIssue {
  if (outcome.status !== "usage-error") {
    assert.fail(`expected a usage error, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.usage;
}

export function invalidOf(outcome: ScenarioCompileOutcome): readonly ValidationIssue[] {
  if (outcome.status !== "invalid") {
    assert.fail(`expected an invalid document, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.issues;
}

export function builtOf(outcome: ScenarioPackBuildOutcome): ScenarioPackBuild {
  if (outcome.status !== "built") {
    assert.fail(`expected a built pack, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.build;
}

export function buildInvalidOf(outcome: ScenarioPackBuildOutcome): readonly ValidationIssue[] {
  if (outcome.status !== "invalid") {
    assert.fail(`expected an invalid pack document, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.issues;
}

export function buildUsageOf(outcome: ScenarioPackBuildOutcome): ScenarioUsageIssue {
  if (outcome.status !== "usage-error") {
    assert.fail(`expected a usage error, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.usage;
}

export function ranOf(outcome: RunJsonScenarioOutcome): RanScenarioCase {
  if (outcome.status !== "ran") {
    assert.fail(`expected a run, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.result;
}

export function refusedOf(outcome: RunJsonScenarioOutcome): readonly PreflightError[] {
  if (outcome.status !== "preflight-refused") {
    assert.fail(`expected a preflight refusal, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.errors;
}

export function runInvalidOf(outcome: RunJsonScenarioOutcome): readonly ValidationIssue[] {
  if (outcome.status !== "invalid") {
    assert.fail(`expected an invalid document, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.issues;
}

export function runUsageOf(outcome: RunJsonScenarioOutcome): ScenarioUsageIssue {
  if (outcome.status !== "usage-error") {
    assert.fail(`expected a usage error, saw ${outcome.status}: ${JSON.stringify(outcome)}`);
  }
  return outcome.usage;
}

/** Issue codes in order, so a census over an issue list is one assertion. */
export function issueCodes(issues: readonly ValidationIssue[]): string[] {
  return issues.map((issue) => issue.code);
}

/** Issue pointers in order; the pointer is how a refusal names its field. */
export function issuePointers(issues: readonly ValidationIssue[]): string[] {
  return issues.map((issue) => issue.pointer);
}
