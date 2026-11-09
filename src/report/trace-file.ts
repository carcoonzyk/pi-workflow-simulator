/**
 * `trace.jsonl` (lane B2, pi-workflow-simulator#20 item 1; design #4 section 2 and
 * #6 section 1).
 *
 * One line, one event, one monotonically increasing `seq`. The file is the kernel's
 * own event stream verbatim: `call.opened`, `call.settled`, `call.reused` and
 * `emit`, each carrying the sequence number the trace projector assigned. Nothing
 * here renumbers, reorders or summarises, because the whole point of the file is
 * that a reader can compare two events by number instead of by wall clock.
 *
 * What is deliberately absent: the runner's control steps and the checks. A
 * control step carries `at`, the event number that triggered it, and the checks
 * live in `report.json`. Neither is a kernel event, and inventing a sequence
 * number for them would forge an order the kernel never observed. The one gap
 * this leaves - the target's own `console` lines, which the kernel does not
 * sequence - is recorded as a contract gap on pi-workflow-simulator#20 rather than
 * given a made-up position here.
 */
import type { SimulationTraceEvent } from "../kernel/trace.ts";

/** A trace line that cannot be trusted as evidence. */
export class TraceFileError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`trace.jsonl is not a valid event stream: ${problems.join("; ")}`);
    this.name = "TraceFileError";
    this.problems = problems;
  }
}

function isSeq(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * Renders the event stream as JSON Lines.
 *
 * Fails closed on anything that would break the ordering promise: a non-positive,
 * non-integer or repeated/reversed sequence number is refused here instead of
 * being written into an evidence file that later readers would trust.
 */
export function renderTraceLines(events: readonly SimulationTraceEvent[]): string {
  const problems: string[] = [];
  let previous = 0;
  events.forEach((event, index) => {
    if (!isSeq(event.seq)) problems.push(`event ${index} has a non-positive integer seq (${String(event.seq)})`);
    else if (event.seq <= previous) problems.push(`event ${index} has seq ${event.seq}, which does not follow ${previous}`);
    else previous = event.seq;
  });
  if (problems.length > 0) throw new TraceFileError(problems);
  return events.map((event) => `${JSON.stringify(event)}\n`).join("");
}

/**
 * Reads the sequence numbers back from a written trace file, re-checking the same
 * invariants. Used by the report writer's read-back step: a file on disk is a
 * claim until it has been parsed again.
 */
export function readTraceSequences(text: string): readonly number[] {
  const problems: string[] = [];
  const sequenceNumbers: number[] = [];
  let previous = 0;
  const lines = text.split("\n").filter((line) => line !== "");
  lines.forEach((line, index) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      problems.push(`line ${index + 1} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      problems.push(`line ${index + 1} is not an event object`);
      return;
    }
    const seq = (parsed as { readonly seq?: unknown }).seq;
    if (!isSeq(seq)) {
      problems.push(`line ${index + 1} has no positive integer seq`);
      return;
    }
    if (seq <= previous) {
      problems.push(`line ${index + 1} has seq ${seq}, which does not follow ${previous}`);
      return;
    }
    previous = seq;
    sequenceNumbers.push(seq);
  });
  if (problems.length > 0) throw new TraceFileError(problems);
  return sequenceNumbers;
}
