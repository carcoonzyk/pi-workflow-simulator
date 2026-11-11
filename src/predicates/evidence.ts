/**
 * Bounded, total readers over {@link PredicateEvidence}.
 *
 * Every reader returns a discriminated result instead of throwing: a predicate
 * that cannot see its evidence reports `failed` with a mechanism name, which is
 * the distinction #39 Q5 asks for ("evidence problems are failed, evaluator
 * faults are error"). Nothing here reads the clock, the filesystem or the
 * kernel - only the projection the runner already recorded.
 */
import { posix } from "node:path";
import { isRecord } from "../contracts/primitives.ts";
import type { CallProjection } from "../contracts/scenario.ts";
import { DEFAULT_OCCURRENCE } from "../contracts/scenario.ts";
import type { LaunchSelectorParam } from "./types.ts";

export type EvidenceRead<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

/** `key@occurrence` label used by every message and locator. */
export function callLabel(call: CallProjection): string {
  return `${call.key}@${call.occurrence}`;
}

export function selectorLabel(selector: LaunchSelectorParam): string {
  return `${selector.key}@${selector.occurrence ?? DEFAULT_OCCURRENCE}`;
}

/** What the run did launch, in open order; bounded so a message cannot grow with the trace. */
export function describeLaunches(calls: readonly CallProjection[], limit = 8): string {
  if (calls.length === 0) return "no launches at all";
  const labels = calls.slice(0, limit).map(callLabel);
  const rest = calls.length - labels.length;
  return rest > 0 ? `${labels.join(", ")} (+ ${rest} more)` : labels.join(", ");
}

export function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "string") return "a string";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}

/**
 * Bounded preview of a value for a failure message.
 *
 * Task and output text may be long and sensitive, so nothing here can dump a
 * whole payload: the preview is capped and marked when truncated (#39 Q5).
 */
export function preview(value: unknown, limit = 64): string {
  let text: string;
  if (typeof value === "string") text = JSON.stringify(value);
  else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = describeValue(value);
    }
  }
  return text.length <= limit ? text : `${text.slice(0, limit)}...`;
}

/**
 * Absolute *lexically*: the evidence is a path an agent declared, not a file the
 * simulator may stat, so the check is `posix.isAbsolute` and nothing else.
 */
export function isAbsolutePosixPath(value: string): boolean {
  return posix.isAbsolute(value);
}

/** Lexical normalization for output bindings: `//x/./y/../z/` and `/x/z` are one binding. */
export function normalizeOutputPath(value: string): string {
  const normalized = posix.normalize(value);
  if (normalized.length > 1 && normalized.endsWith("/")) return normalized.slice(0, -1);
  return normalized;
}

/** One actual launch by `{ key, occurrence }`; a missing selector is a failed check. */
export function selectLaunch(calls: readonly CallProjection[], selector: LaunchSelectorParam): EvidenceRead<CallProjection> {
  const occurrence = selector.occurrence ?? DEFAULT_OCCURRENCE;
  const found = calls.find((call) => call.key === selector.key && call.occurrence === occurrence);
  if (found === undefined) {
    return {
      ok: false,
      message: `no actual launch matches ${selectorLabel(selector)}; the run launched ${describeLaunches(calls)}`,
    };
  }
  return { ok: true, value: found };
}

/** The task text a launch carried, or a named refusal when it carried something else. */
export function readTask(call: CallProjection): EvidenceRead<string> {
  const task = call.params["task"];
  if (typeof task !== "string") {
    return { ok: false, message: `launch ${callLabel(call)} carried ${describeValue(task)} as its task; text assertions need a string` };
  }
  return { ok: true, value: task };
}

/** The child output a launch produced, or a named refusal for pending/rejected/non-string. */
export function readOutput(call: CallProjection): EvidenceRead<string> {
  if (call.outcome !== "fulfilled") {
    return { ok: false, message: `launch ${callLabel(call)} ended ${call.outcome}, so it produced no output` };
  }
  if (!isRecord(call.result)) {
    return { ok: false, message: `launch ${callLabel(call)} settled without a child result record` };
  }
  const output = call.result["output"];
  if (typeof output !== "string") {
    return { ok: false, message: `launch ${callLabel(call)} carried ${describeValue(output)} as its output; text assertions need a string` };
  }
  return { ok: true, value: output };
}
