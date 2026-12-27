import { AssertionError } from "node:assert";
import type { CheckContext, CheckRecord, InvariantCheck } from "../contracts/scenario.ts";

/**
 * Named in-scenario assertions (design #6 section 2).
 *
 * The distinction the verdict depends on:
 *
 * - a *false assertion* (`assert.equal` throwing `AssertionError`) means the
 *   workflow broke an invariant: `failed` -> VIOLATION;
 * - a check that throws on its own (a TypeError from reading evidence that is not
 *   there, a malformed return) means the scenario is broken: `error` ->
 *   SIMULATION_ERROR.
 *
 * Every check runs, in declaration order, even after a failure: a scenario that
 * reported only its first problem would hide the rest of the evidence.
 */
export async function runChecks(
  checks: Readonly<Record<string, InvariantCheck>>,
  context: CheckContext,
): Promise<readonly CheckRecord[]> {
  const records: CheckRecord[] = [];
  for (const [name, check] of Object.entries(checks)) {
    try {
      await check(context);
      records.push({ name, status: "passed" });
    } catch (error) {
      records.push({
        name,
        status: error instanceof AssertionError ? "failed" : "error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return records;
}
