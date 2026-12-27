#!/usr/bin/env node
/**
 * Recorded boundary probe (pi-workflow-simulator#23 item 3, "result shape" row).
 *
 * The runner validates the *entry* shape (exactly one of return/throw, a legal
 * selector) and turns a violation into `invalid-entry`/SIMULATION_ERROR. It does not
 * validate the *payload* a `return` entry carries: this probe submits a table entry
 * whose return value is not a child-result record and records what really happens.
 *
 * This is a probe, not a gate: it documents a boundary the ticket's four named
 * scenario-data defects do not cover, so a reader is not left believing "shape error"
 * always means SIMULATION_ERROR. Changing the behaviour is a `src/**` decision and was
 * out of scope for the B6 lane.
 *
 *   node docs/evidence/B/probe-return-payload.mjs
 */
import { runLeg } from "../../../test/e2e/harness.ts";

const malformedPayload = {
  target: { path: "targets/single-launch.js", sha256: "235a22fc661b6cfbf8b757b98e1dc4782cbf551e95728bb99e50c7f5875cd66e" },
  args: { ticket: 23 },
  // A string where the launch contract promises a child-result record.
  results: [{ when: { key: "lane-a" }, return: "not-a-record" }],
  checks: {},
  expect: { verdict: "PASS" },
};

const result = await runLeg("errors/unconsumed-entry.ts", malformedPayload);
console.log(
  JSON.stringify({
    case: "return payload is a string, not a child-result record",
    verdict: result.verdict,
    boundary: result.execution.outcome,
    failureKind: result.execution.failureKind,
    error: result.result.error?.message,
    launches: result.calls.map((call) => `${call.key}@${call.occurrence}:${call.outcome}`),
    faults: result.faults.map((fault) => fault.code),
  }),
);
