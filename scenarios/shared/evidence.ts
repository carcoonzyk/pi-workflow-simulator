/**
 * Pure evidence readers shared by the incident scenarios (pi-workflow-simulator#6
 * section 4: shared *pure* predicates are allowed; they must not decide a
 * verdict, infer topology, or turn a target's self-report into a fact).
 *
 * Everything here is read-only over what the runner already projected:
 * `CallProjection` for one actual fake launch, and the target script's own
 * public return value. The helpers narrow shapes with `assert`, so a shape
 * mismatch is a *false assertion* (`failed`) rather than a thrown TypeError
 * (`error`, i.e. SIMULATION_ERROR) - design #6 section 2 keeps those apart on
 * purpose: "the record is not the shape this incident had" is a failed
 * reproduction, not a broken simulator.
 */
import assert from "node:assert/strict";
import type { CallProjection, ScenarioResultView } from "../../src/contracts/scenario.ts";
import { isRecord } from "../../src/contracts/primitives.ts";

/** A record, or a named assertion failure (never a TypeError). */
export function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    assert.fail(`${label} must be an object, saw ${value === null ? "null" : Array.isArray(value) ? "an array" : typeof value}`);
  }
  return value;
}

/** The target script's public return value as a report record. */
export function reportOf(result: ScenarioResultView): Record<string, unknown> {
  return requireRecord(result.value, "the target's public result");
}

/** `report.summary` - the workflow's own accounting of the run. */
export function summaryOf(report: Record<string, unknown>): Record<string, unknown> {
  return requireRecord(report["summary"], "report.summary");
}

/** One numeric summary counter; a non-number is a failed reproduction, not an error. */
export function summaryCount(summary: Record<string, unknown>, field: string): number {
  const value = summary[field];
  if (typeof value !== "number") assert.fail(`report.summary.${field} must be a number, saw ${typeof value}`);
  return value;
}

/** Every per-ticket record the report carries, in report order. */
export function ticketRecords(report: Record<string, unknown>): readonly Record<string, unknown>[] {
  const stages = report["stages"];
  if (!Array.isArray(stages)) assert.fail("report.stages must be an array");
  const records: Record<string, unknown>[] = [];
  for (const [index, stage] of stages.entries()) {
    const holder = requireRecord(stage, `report.stages[${index}]`);
    const results = holder["results"];
    if (!Array.isArray(results)) assert.fail(`report.stages[${index}].results must be an array`);
    for (const result of results) records.push(requireRecord(result, `report.stages[${index}].results[]`));
  }
  return records;
}

/** The ticket records the workflow itself put in `summary.failed`. */
export function failedRecords(report: Record<string, unknown>): readonly Record<string, unknown>[] {
  const failed = summaryOf(report)["failed"];
  if (!Array.isArray(failed)) assert.fail("report.summary.failed must be an array");
  return failed.map((entry, index) => requireRecord(entry, `report.summary.failed[${index}]`));
}

/** `key@occurrence` in launch order: the actual calls, never the table's order. */
export function callSequence(calls: readonly CallProjection[]): string[] {
  return calls.map((call) => `${call.key}@${call.occurrence}`);
}

/** One actual launch by key + occurrence; a missing launch is a named failure. */
export function callOf(calls: readonly CallProjection[], key: string, occurrence = 1): CallProjection {
  const call = calls.find((candidate) => candidate.key === key && candidate.occurrence === occurrence);
  if (call === undefined) {
    assert.fail(`no actual launch for ${key}@${occurrence}; the run made ${JSON.stringify(callSequence(calls))}`);
  }
  return call;
}

/** The task text a workflow handed to one child - the payload under test. */
export function taskOf(call: CallProjection): string {
  const task = call.params["task"];
  if (typeof task !== "string") assert.fail(`the launch for '${call.key}' carried no task text, saw ${typeof task}`);
  return task;
}

/** The child's returned `{ ok, output }`; `output` is the text a workflow reads. */
export function childOutput(call: CallProjection): { readonly ok: unknown; readonly output: string } {
  const result = requireRecord(call.result, `the launch for '${call.key}' returned no record`);
  const output = result["output"];
  if (typeof output !== "string") assert.fail(`the launch for '${call.key}' returned no string output, saw ${typeof output}`);
  return { ok: result["ok"], output };
}

/** True when the task text has the named section and something after it. */
export function sectionBody(task: string, heading: string): string {
  const index = task.lastIndexOf(heading);
  return index === -1 ? "" : task.slice(index + heading.length).trim();
}
