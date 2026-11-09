/**
 * R2 positive control: the *same* delivery gate must still let a delivered
 * ticket through.
 *
 * Why this exists (design #6 section 4: a shared predicate needs its own positive
 * and negative fixture): without it, the fix leg's green only proves the gate is
 * not a no-op. A degenerate "always report ok:false" patch would satisfy
 * `undelivered-not-counted-as-passed` just as well, and would be a worse
 * regression than the incident. This leg runs the same fix target, the same args
 * and a reviewer that declares `ticket_delivered: true`, and requires the ticket
 * to be counted as passed.
 *
 * It is *not* one of the two legs #18 asks for: its result table and checks are
 * genuinely different (there is no undelivered declaration in it), which is why it
 * must not be counted as "the fix leg turned green".
 */
import assert from "node:assert/strict";
import type {
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import {
  callOf,
  childOutput,
  failedRecords,
  reportOf,
  summaryCount,
  summaryOf,
  ticketRecords,
} from "../shared/evidence.ts";
import { R2_ARGS, R2_PROJECT, R2_TICKET, R2_WORKER_DELIVERY } from "./definition.ts";

const DELIVERED_REVIEW = [
  "VERDICT: PASS",
  "",
  "```yaml",
  "ticket_delivered: true",
  "commits_in_lane: 1",
  "```",
].join("\n");

export const R2_CONTROL_RESULTS: readonly ResultEntry[] = [
  { when: { key: `${R2_TICKET}-w1` }, return: { ok: true, output: R2_WORKER_DELIVERY } },
  { when: { key: `${R2_TICKET}-r1` }, return: { ok: true, output: DELIVERED_REVIEW } },
];

export const R2_CONTROL_CHECK_NAMES = {
  /** The other side of the declaration: it really says delivered. */
  declaresDelivered: "reviewer-declares-ticket-delivered",
  /** The gate must not over-block: a delivered ticket is still counted. */
  counts: "delivered-ticket-still-counted-as-passed",
} as const;

export const R2_CONTROL_CHECKS: Readonly<Record<string, InvariantCheck>> = {
  [R2_CONTROL_CHECK_NAMES.declaresDelivered]: ({ calls }) => {
    const { output } = childOutput(callOf(calls, `${R2_TICKET}-r1`));
    assert.match(output, /ticket_delivered:\s*true/, "the control's delivery declaration must be in the evidence the workflow read");
  },

  [R2_CONTROL_CHECK_NAMES.counts]: ({ result }) => {
    const report = reportOf(result);
    assert.strictEqual(summaryCount(summaryOf(report), "passed"), 1, "a declared-delivered ticket must still be counted as passed");
    assert.strictEqual(report["ok"], true);
    const [record] = ticketRecords(report);
    assert.ok(record !== undefined, "the report must carry the ticket's own record");
    assert.strictEqual(record["stage"], "pass");
    assert.deepEqual(failedRecords(report), [], `the delivered ticket must not appear among failures`);
    assert.equal(`${R2_PROJECT}#${R2_TICKET}`, record["ticket"]);
  },
};

/** The control definition over the R2 fix target. */
export function r2ControlDefinition(target: ScenarioTarget, expect: ReproductionExpectation): ScenarioDefinition {
  return { target, args: R2_ARGS, results: R2_CONTROL_RESULTS, checks: R2_CONTROL_CHECKS, expect };
}
