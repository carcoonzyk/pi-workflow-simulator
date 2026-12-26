import test from "node:test";
import assert from "node:assert/strict";
import { readTraceSequences, renderTraceLines } from "../../src/report/trace-file.ts";
import type { SimulationTraceEvent } from "../../src/kernel/trace.ts";

/**
 * `trace.jsonl` (pi-workflow-simulator#20 item 1, design #6 section 1).
 *
 * The file promises one event per line and a strictly increasing `seq`. Both
 * halves are checked on write *and* on read-back, because a file that was written
 * once is still a claim.
 */
const OPENED: SimulationTraceEvent = { seq: 1, kind: "call.opened", callId: "call-1", key: "104-w1", occurrence: 1, params: { task: "x" } };
const SETTLED: SimulationTraceEvent = { seq: 2, kind: "call.settled", callId: "call-1", key: "104-w1", occurrence: 1, outcome: "fulfilled" };

test("one event per line, in the order the kernel assigned", () => {
  const text = renderTraceLines([OPENED, SETTLED]);
  const lines = text.split("\n").filter((line) => line !== "");
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map((line) => JSON.parse(line).seq), [1, 2]);
  assert.deepEqual(lines.map((line) => JSON.parse(line).kind), ["call.opened", "call.settled"]);
  assert.deepEqual(readTraceSequences(text), [1, 2]);
});

test("an empty event stream is a real (if unusual) trace", () => {
  assert.equal(renderTraceLines([]), "");
  assert.deepEqual(readTraceSequences(""), []);
});

test("a broken order is refused instead of written into evidence", () => {
  const cases: readonly { readonly events: readonly SimulationTraceEvent[]; readonly message: RegExp }[] = [
    { events: [OPENED, OPENED], message: /does not follow/u },
    { events: [SETTLED, OPENED], message: /does not follow/u },
    { events: [{ ...OPENED, seq: 0 }], message: /non-positive integer seq/u },
    { events: [{ ...OPENED, seq: 1.5 }], message: /non-positive integer seq/u },
  ];
  for (const { events, message } of cases) {
    assert.throws(() => renderTraceLines(events), (error: unknown) => {
      // #95 fix round 1: the class is module-internal; what a caller can observe and
      // depend on is the `name` it puts on the wire plus the problems in the message.
      assert.ok(error instanceof Error, "a broken trace is a named failure");
      assert.equal(error.name, "TraceFileError", "a broken trace is a named failure");
      assert.match(error.message, message);
      return true;
    });
  }
});

test("read-back re-checks the same invariants and names the offending line", () => {
  assert.throws(() => readTraceSequences(`${JSON.stringify(OPENED)}\n${JSON.stringify(OPENED)}\n`), /line 2 has seq 1/u);
  assert.throws(() => readTraceSequences("not json\n"), /line 1 is not JSON/u);
  assert.throws(() => readTraceSequences(`${JSON.stringify({ kind: "emit" })}\n`), /no positive integer seq/u);
  assert.throws(() => readTraceSequences("[1,2]\n"), /not an event object/u);
});
