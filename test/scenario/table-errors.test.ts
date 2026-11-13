import test from "node:test";
import assert from "node:assert/strict";
import type { ScenarioFaultCode } from "../../src/scenario/types.ts";
import { createResultTable } from "../../src/scenario/table.ts";
import { ScenarioTableError } from "../../src/scenario/errors.ts";
import { delivered, faultCodes, scenarioHarness } from "./fixtures.ts";

/**
 * The fault-code census (pi-workflow-simulator#21 item 2).
 *
 * Every code in the closed registry has exactly one kind of producer, and each
 * one is exercised somewhere in this directory. Two of the nine can only be
 * produced *before* the kernel runs: a duplicated result entry (which A3's
 * defineScenario does not reject - it only checks each entry on its own) and a
 * malformed entry (which the preflight refuses first, so the table guard is
 * defence in depth and is proven at the seam where it lives).
 */
/**
 * Every fault code the runner can name, with the case that produces it.
 *
 * `Record<ScenarioFaultCode, string>` **is** the census (pi-workflow-simulator#95 replaced
 * reading the module's own array back): a code added to the closed vocabulary adds a member
 * to the type, and this record then fails to type-check until a producing case is named.
 * That is the same "no code without a case" rule one stage earlier, and it cannot be
 * satisfied by relabelling a list.
 */
const EXERCISED: Readonly<Record<ScenarioFaultCode, string>> = {
  "invalid-entry": "this file (table seam)",
  "duplicate-entry": "this file (end to end)",
  "control-target-missing": "control.test.ts",
  "control-duplicate-target": "control.test.ts",
  "unknown-call": "duplicate-match.test.ts",
  "duplicate-match": "duplicate-match.test.ts",
  "unconsumed-entry": "unconsumed-entry.test.ts",
  "unaccounted-pending": "pending.test.ts",
  "control-unfired": "control.test.ts",
  watchdog: "stop-timeout.test.ts",
};

test("the fault registry is closed and every code names the test that exercises it", async () => {
  const codes = Object.keys(EXERCISED) as readonly ScenarioFaultCode[];
  assert.equal(new Set(codes).size, codes.length, "a code listed twice would hide a missing one");
  for (const code of codes) assert.notEqual(EXERCISED[code].trim(), "", code + " must name the case that produces it");

  // The two codes this file owns are produced here, not merely listed.
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: 'const only = await runs.run("a", { agent: "worker", task: "single launch" });\nreturn only.output;',
      results: [
        { when: { key: "a" }, return: delivered("FIRST") },
        { when: { key: "a", occurrence: 1 }, return: delivered("SECOND") },
      ],
    });
    assert.deepEqual(faultCodes(result), ["duplicate-entry"], "the end-to-end producer of duplicate-entry");
  } finally {
    harness.dispose();
  }
  assert.throws(
    () => createResultTable([{ when: { key: "a" }, return: delivered("BOTH"), throw: { name: "Error", message: "BOTH" } } as never], new Set<string>()),
    (error: unknown) => error instanceof ScenarioTableError && error.code === "invalid-entry",
    "the table seam producer of invalid-entry",
  );
});

test("two entries for one selector never start a run", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: 'const only = await runs.run("a", { agent: "worker", task: "single launch" });\nreturn only.output;',
      results: [
        { when: { key: "a" }, return: delivered("FIRST") },
        { when: { key: "a", occurrence: 1 }, return: delivered("SECOND") },
      ],
    });

    assert.equal(result.verdict, "SIMULATION_ERROR");
    assert.deepEqual(faultCodes(result), ["duplicate-entry"]);
    assert.equal(result.kernel, null);
    assert.deepEqual(result.calls, []);
  } finally {
    harness.dispose();
  }
});

test("the table refuses a malformed entry at its own seam", () => {
  assert.throws(
    () =>
      createResultTable(
        [
          {
            when: { key: "a" },
            return: delivered("BOTH"),
            throw: { name: "Error", message: "BOTH" },
          } as never,
        ],
        new Set<string>(),
      ),
    (error: unknown) => error instanceof ScenarioTableError && error.code === "invalid-entry",
    "an entry that is both return and throw can never answer a launch",
  );
});
