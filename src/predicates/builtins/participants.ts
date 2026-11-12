/**
 * The R6 pair: `launch.declarations` and `writes.no_overlap` (#39 Q7).
 *
 * They answer two different questions and are deliberately independent, so each
 * can turn red on its own:
 *
 * - `launch.declarations` owns the *identity* facts: every launch is declared
 *   exactly once, the declared agent is the agent the launch really named, a
 *   reader holds no write slot and a writer/merger names the paths it writes;
 * - `writes.no_overlap` owns the *concurrency* fact: two declared writers must not
 *   share a cwd, a declared path and an overlapping launch lifetime.
 *
 * A launch that is missing from the trace is a declaration finding; the overlap
 * predicate skips it rather than reporting the same defect twice.
 */
import type { Participant, ParticipantsParams, PredicateEvidence, PredicateVerdict, PredicateSpecOf } from "../types.ts";
import type { CallProjection } from "../../contracts/scenario.ts";
import { declaredSameCwd, lifetimesOverlap, sharedPaths } from "../intervals.ts";
import { callLabel, preview } from "../evidence.ts";
import { PARTICIPANTS_SCHEMA } from "../schema-parts.ts";

function joined(problems: readonly string[]): PredicateVerdict {
  if (problems.length === 0) return { ok: true };
  const shown = problems.slice(0, 4).join("; ");
  const rest = problems.length > 4 ? ` (+${problems.length - 4} more)` : "";
  return { ok: false, message: `${shown}${rest}`, locator: { kind: "declaration" } };
}

/** Declarations by key, with repeats named once instead of silently overwriting. */
function declarationIndex(participants: readonly Participant[], problems: string[]): ReadonlyMap<string, Participant> {
  const declared = new Map<string, Participant>();
  for (const entry of participants) {
    if (declared.has(entry.key)) {
      problems.push(`participant '${entry.key}' is declared more than once; one launch has exactly one declaration`);
      continue;
    }
    declared.set(entry.key, entry);
    if (new Set(entry.writes).size !== entry.writes.length) {
      problems.push(`declared write paths for '${entry.key}' repeat; a declaration must not pad its write set`);
    }
    if (entry.role === "reader") {
      if (entry.writes.length > 0) {
        problems.push(`declared reader '${entry.key}' holds write paths (${entry.writes.join(", ")}); a reader holds no write slot`);
      }
      continue;
    }
    if (entry.writes.length === 0) {
      problems.push(`declared ${entry.role} '${entry.key}' names no write path; a writer must declare what it may write`);
    }
  }
  return declared;
}

export const LAUNCH_DECLARATIONS_SPEC = {
  name: "launch.declarations",
  version: 1,
  summary: "every launch is declared exactly once, with its real agent and a consistent role/write set",
  params: PARTICIPANTS_SCHEMA,
  evaluate: (params: ParticipantsParams, evidence: PredicateEvidence): PredicateVerdict => {
    const problems: string[] = [];
    const declared = declarationIndex(params.participants, problems);
    const launched = new Map<string, CallProjection[]>();
    for (const call of evidence.calls) {
      const list = launched.get(call.key);
      if (list === undefined) launched.set(call.key, [call]);
      else list.push(call);
    }
    for (const [key, calls] of launched) {
      const entry = declared.get(key);
      if (entry === undefined) {
        problems.push(
          `launch ${calls.map(callLabel).join(", ")} has no declaration; every participant must be declared explicitly - neither an agent name nor a key name grants a slot`,
        );
        continue;
      }
      if (calls.length > 1) {
        problems.push(`participant '${key}' was launched ${calls.length} times (${calls.map(callLabel).join(", ")}); one declaration describes exactly one actual launch`);
      }
      for (const call of calls) {
        const agent = call.params["agent"];
        if (agent !== entry.agent) {
          problems.push(`launch ${callLabel(call)} named agent ${preview(agent)}, but the declaration says '${entry.agent}'`);
        }
      }
    }
    for (const key of declared.keys()) {
      if (!launched.has(key)) problems.push(`declared participant '${key}' was never launched; a phantom declaration would hide a missing lane`);
    }
    return joined(problems);
  },
} satisfies PredicateSpecOf<"launch.declarations@1">;

export const WRITES_NO_OVERLAP_SPEC = {
  name: "writes.no_overlap",
  version: 1,
  summary: "no two declared writers share a cwd, a write path and an overlapping lifetime",
  params: PARTICIPANTS_SCHEMA,
  evaluate: (params: ParticipantsParams, evidence: PredicateEvidence): PredicateVerdict => {
    const firstCallByKey = new Map<string, CallProjection>();
    for (const call of evidence.calls) {
      if (!firstCallByKey.has(call.key)) firstCallByKey.set(call.key, call);
    }
    const writable = params.participants.filter((entry) => entry.role !== "reader");
    const conflicts: string[] = [];
    for (let left = 0; left < writable.length; left += 1) {
      const first = writable[left];
      if (first === undefined) continue;
      for (let right = left + 1; right < writable.length; right += 1) {
        const second = writable[right];
        if (second === undefined || second.key === first.key) continue;
        const shared = sharedPaths(first.writes, second.writes);
        if (shared.length === 0) continue;
        const firstCall = firstCallByKey.get(first.key);
        const secondCall = firstCallByKey.get(second.key);
        // A missing launch is the declaration check's finding; it is not reported twice here.
        if (firstCall === undefined || secondCall === undefined) continue;
        if (!declaredSameCwd(firstCall, secondCall)) continue;
        if (!lifetimesOverlap(firstCall, secondCall)) continue;
        const cwd = String(firstCall.params["cwd"]);
        conflicts.push(
          `${first.key} (${first.role}) and ${second.key} (${second.role}) both write ${shared.join(", ")} in ${cwd} on overlapping intervals ` +
            `[${firstCall.openedAt}, ${firstCall.settledAt ?? "open"}] and [${secondCall.openedAt}, ${secondCall.settledAt ?? "open"}]`,
        );
      }
    }
    if (conflicts.length === 0) return { ok: true };
    return {
      ok: false,
      message: `concurrent writers must not share a cwd and a write path: ${conflicts.join("; ")}`,
      locator: { kind: "declaration" },
    };
  },
} satisfies PredicateSpecOf<"writes.no_overlap@1">;

export const PARTICIPANT_SPECS = [LAUNCH_DECLARATIONS_SPEC, WRITES_NO_OVERLAP_SPEC];
