/**
 * Minimal scenario-module loading (lane A3, pi-workflow-simulator#14).
 *
 * A3 reads only the identity-bearing facts a preflight needs: the target path
 * and digest, and the original args. Full runtime loading - results table,
 * control steps, checks, expectation - is B0, so this module validates shapes and
 * never executes, resolves or interprets a scenario.
 *
 * Why it takes an already-imported namespace instead of a path: importing a
 * scenario module at runtime needs a dynamically built specifier, and the project
 * bans exactly that (`test/guards/dispatch-scanner.ts`: an unresolved dynamic
 * import is a finding, not a pass). Keeping module resolution out of the
 * preflight also keeps the preflight total: given the same namespace and files it
 * either refuses or assembles identity, and never runs scenario code.
 */
import { SIMULATION_VERDICTS } from "../contracts/verdict.ts";
import { isNonEmptyString, isRecord, isSha256Hex } from "../contracts/primitives.ts";
import type { ScenarioDefinition } from "../contracts/scenario.ts";

/** A scenario module that cannot be loaded as a scenario; always a preflight failure. */
export class ScenarioModuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScenarioModuleError";
  }
}

function fail(path: string, message: string): never {
  throw new ScenarioModuleError(`${path}: ${message}`);
}

function checkTarget(target: unknown): void {
  if (!isRecord(target)) fail("scenario.target", "must be an object with path and sha256");
  if (!isNonEmptyString(target["path"])) fail("scenario.target.path", "must be a non-empty path");
  if (!isSha256Hex(target["sha256"])) fail("scenario.target.sha256", "must be a lowercase sha256 hex digest");
}

function checkArgs(args: unknown): void {
  if (!isRecord(args)) fail("scenario.args", "must be an object of the original workflow args");
}

/** One `{ key, occurrence }` selector; a bare string is not accepted here (B0 owns shorthand). */
function checkSelector(value: unknown, path: string): void {
  if (!isRecord(value)) fail(path, "must be a { key, occurrence } selector");
  if (!isNonEmptyString(value["key"])) fail(`${path}.key`, "must be a non-empty string");
  const occurrence = value["occurrence"];
  if (occurrence !== undefined && (!Number.isInteger(occurrence) || (occurrence as number) <= 0)) {
    fail(`${path}.occurrence`, "must be a positive integer when present");
  }
  for (const key of Object.keys(value)) {
    if (key !== "key" && key !== "occurrence") fail(`${path}.${key}`, "is not part of the selector shape");
  }
}

function checkResults(results: unknown): void {
  if (!Array.isArray(results)) fail("scenario.results", "must be an array of result entries");
  results.forEach((entry: unknown, index: number) => {
    const path = `scenario.results[${index}]`;
    if (!isRecord(entry)) fail(path, "must be an object");
    checkSelector(entry["when"], `${path}.when`);
    const hasReturn = Object.hasOwn(entry, "return");
    const hasThrow = Object.hasOwn(entry, "throw");
    if (hasReturn === hasThrow) fail(path, `takes exactly one of return/throw, got ${hasReturn ? "both" : "neither"}`);
    if (hasThrow) {
      const thrown = entry["throw"];
      if (!isRecord(thrown)) fail(`${path}.throw`, "must be a { name, message } object");
      if (!isNonEmptyString(thrown["name"])) fail(`${path}.throw.name`, "must be a non-empty string");
      if (typeof thrown["message"] !== "string") fail(`${path}.throw.message`, "must be a string");
    }
  });
}

function checkControls(controls: unknown): void {
  if (controls === undefined) return;
  if (!Array.isArray(controls)) fail("scenario.controls", "must be an array of control steps when present");
  controls.forEach((step: unknown, index: number) => {
    const path = `scenario.controls[${index}]`;
    if (!isRecord(step)) fail(path, "must be an object");
    const afterStarted = step["afterStarted"];
    if (afterStarted !== undefined) {
      if (!Array.isArray(afterStarted)) fail(`${path}.afterStarted`, "must be an array of selectors");
      afterStarted.forEach((selector: unknown, position: number) => checkSelector(selector, `${path}.afterStarted[${position}]`));
    }
    const actions = ["resolve", "timeout", "stop"].filter((key) => Object.hasOwn(step, key));
    if (actions.length !== 1) fail(path, `takes exactly one of resolve/timeout/stop, got ${actions.length === 0 ? "none" : actions.join(" + ")}`);
    if (Object.hasOwn(step, "resolve")) checkSelector(step["resolve"], `${path}.resolve`);
    if (Object.hasOwn(step, "timeout") && step["timeout"] !== true) fail(`${path}.timeout`, "must be true");
    if (Object.hasOwn(step, "stop") && !isNonEmptyString(step["stop"])) fail(`${path}.stop`, "must be a non-empty reason string");
  });
}

function checkChecks(checks: unknown): void {
  if (!isRecord(checks)) fail("scenario.checks", "must be an object of named invariant checks");
  for (const [name, check] of Object.entries(checks)) {
    if (typeof check !== "function") fail(`scenario.checks.${name}`, "must be a function (a scenario assertion)");
  }
}

function checkExpect(expect: unknown): void {
  if (!isRecord(expect)) fail("scenario.expect", "must be an object with a verdict");
  const verdict = expect["verdict"];
  if (typeof verdict !== "string" || !(SIMULATION_VERDICTS as readonly string[]).includes(verdict)) {
    fail("scenario.expect.verdict", `must be one of ${SIMULATION_VERDICTS.join(", ")}`);
  }
  const failedChecks = expect["failedChecks"];
  if (failedChecks === undefined) return;
  if (!Array.isArray(failedChecks)) fail("scenario.expect.failedChecks", "must be an array of check names when present");
  failedChecks.forEach((name: unknown, index: number) => {
    if (!isNonEmptyString(name)) fail(`scenario.expect.failedChecks[${index}]`, "must be a non-empty check name");
  });
}

/**
 * Shape-checks one scenario definition and returns it typed. Shape only: it never
 * evaluates a check, resolves a selector against a launch, or interprets a
 * control step (design #3 leaves those to the runtime, i.e. B0/B1).
 */
export function defineScenario(definition: unknown): ScenarioDefinition {
  if (!isRecord(definition)) fail("scenario", "must be an object exported as the module's default");
  checkTarget(definition["target"]);
  checkArgs(definition["args"]);
  checkResults(definition["results"]);
  checkControls(definition["controls"]);
  checkChecks(definition["checks"]);
  checkExpect(definition["expect"]);
  // SAFETY: every field the ScenarioDefinition type declares has just been checked
  // for shape above; TypeScript cannot narrow an `unknown` through a sequence of
  // validator calls, and the checks are the only thing standing between a scenario
  // file and the runtime (B0), so they are what the cast rests on.
  return definition as unknown as ScenarioDefinition;
}

/** Picks the default export of an already-imported module namespace and shape-checks it. */
export function readScenarioDefinition(namespace: unknown): ScenarioDefinition {
  if (namespace === undefined || namespace === null) {
    fail("scenario module", "was not supplied; A3 does not import scenario modules (B0 owns runtime loading)");
  }
  if (!isRecord(namespace)) fail("scenario module", "must be the imported module namespace object");
  if (!Object.hasOwn(namespace, "default")) fail("scenario module", "has no default export; one module default-exports one scenario");
  return defineScenario(namespace["default"]);
}

