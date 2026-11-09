/**
 * The R5 resume ledger (lane B5, pi-workflow-simulator#22 item 1).
 *
 * When the run is aborted the kernel rejects the workflow script, so the target's
 * return value does not exist: there is no report to read. The only place a
 * completed result can still be observed is the decision the target already made
 * with it - here, the machine-readable ledger it hands to the lane that is still
 * in flight, so a resume can continue instead of re-doing finished work.
 *
 * This module only parses that declaration. It never decides whether the ledger is
 * acceptable: a missing or malformed ledger is `undefined`, and the scenario's
 * named check turns that into a `failed` assertion (VIOLATION) rather than a
 * thrown TypeError (SIMULATION_ERROR) - design #6 section 2.
 */
import { isRecord } from "../../src/contracts/primitives.ts";

/** Fixed line prefix the target writes; the JSON body is one line, as JSON.stringify emits it. */
export const RESUME_LEDGER_MARKER = "RESUME_LEDGER: ";

export type ResumeLedgerEntry = Readonly<Record<string, unknown>>;

/**
 * The ledger the task text carries, or `undefined` when the target handed none
 * forward. The last marker wins: a target that quotes an earlier ledger verbatim
 * cannot make a stale copy look like the current one.
 */
export function readResumeLedger(task: string): readonly ResumeLedgerEntry[] | undefined {
  const index = task.lastIndexOf(RESUME_LEDGER_MARKER);
  if (index === -1) return undefined;
  const line = task.slice(index + RESUME_LEDGER_MARKER.length).split("\n")[0] ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.trim());
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const entries: ResumeLedgerEntry[] = [];
  for (const item of parsed) {
    if (!isRecord(item)) return undefined;
    entries.push(item);
  }
  return entries;
}
