/**
 * E2E simulation-error legs (#23 item 3; design #3, #4 section 3, #6 section 2).
 *
 * Three scenario-data defects that the *runner* must own rather than a check:
 *
 * - the target launches a key the table never describes (`unknown-call`);
 * - the table describes a launch the target never makes (`unconsumed-entry`);
 * - the table declares the same selector twice (`duplicate-entry`, refused before the
 *   kernel starts).
 *
 * All three compose SIMULATION_ERROR, and a passing check must not be able to mask
 * them. The fourth named item - a malformed entry shape (`invalid-entry`) - cannot
 * reach the runner: the scenario module shape is refused at the preflight, and the
 * table seam keeps the same `ScenarioTableError` path as `duplicate-entry`. Both
 * halves are pinned in `test/e2e/simulation-errors.test.ts`.
 */
import assert from "node:assert/strict";
import type {
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../../src/contracts/scenario.ts";
import { launch } from "../../../src/checks/predicates.ts";

export type ErrorCase = "unknown-call" | "unconsumed-entry" | "duplicate-entry";

/** The child payload the table answers; the check names it so an empty answer cannot pass. */
export const ERROR_TARGET_OUTPUT = "E2E_SINGLE_LAUNCH_OUTPUT";

export const ERROR_CHECK_NAMES = {
  unknownLaunchRefused: "the-unknown-launch-is-refused",
  describedLaunchSucceeded: "the-described-launch-really-succeeded",
} as const;

export function errorResults(fault: ErrorCase): readonly ResultEntry[] {
  switch (fault) {
    case "unknown-call":
      // The table describes nothing: the target's launch is the defect.
      return [];
    case "unconsumed-entry":
      return [
        { when: { key: "lane-a" }, return: { ok: true, output: ERROR_TARGET_OUTPUT } },
        { when: { key: "ghost" }, return: { ok: true, output: "E2E_NEVER_ASKED" } },
      ];
    case "duplicate-entry":
      return [
        { when: { key: "lane-a" }, return: { ok: true, output: ERROR_TARGET_OUTPUT } },
        { when: { key: "lane-a", occurrence: 1 }, return: { ok: true, output: "E2E_SECOND_ENTRY" } },
      ];
  }
}

const unknownLaunchRefused: InvariantCheck = ({ result, calls }) => {
  // The effective outcome is `simulation-error` (the runner fault outranks the
  // kernel's rejection), so the check asserts the *call* fact, not the boundary.
  assert.ok(result.error !== undefined, "the refused launch keeps the kernel's rejection shape");
  assert.match(result.error.message, /no result table entry for 'ghost@1'/u);
  const ghost = launch(calls, { key: "ghost" });
  assert.ok(ghost !== undefined, "the refused launch is still recorded - the evidence is not erased");
  assert.equal(ghost.outcome, "rejected");
};

const describedLaunchSucceeded: InvariantCheck = ({ result }) => {
  // The public value is intact even though the effective outcome is
  // `simulation-error`: the surplus table entry, not the target, is the defect.
  assert.equal(result.value, ERROR_TARGET_OUTPUT, "a passing check must not be able to mask the runner fault");
};

const CHECKS: Readonly<Record<ErrorCase, Readonly<Record<string, InvariantCheck>>>> = {
  "unknown-call": { [ERROR_CHECK_NAMES.unknownLaunchRefused]: unknownLaunchRefused },
  "unconsumed-entry": { [ERROR_CHECK_NAMES.describedLaunchSucceeded]: describedLaunchSucceeded },
  // A table refused before the kernel never reaches the checks at all.
  "duplicate-entry": {},
};

/** One scenario definition; every leg expects SIMULATION_ERROR with no failed check. */
export function errorDefinition(
  target: ScenarioTarget,
  fault: ErrorCase,
  expect: ReproductionExpectation,
): ScenarioDefinition {
  return {
    target,
    args: { ticket: 23 },
    results: errorResults(fault),
    checks: CHECKS[fault],
    expect,
  };
}
