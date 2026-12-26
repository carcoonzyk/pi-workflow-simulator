import type { LaunchChildResult, LaunchFault, LaunchOutcome, LaunchRequest } from "../../src/contracts/launch.ts";
import type { KernelLaunch } from "../../src/kernel/launch-bridge.ts";

/**
 * Result-table launch: the simulation leg of the differential test
 * (pi-workflow-simulator#14 item 3; design #4 section 2).
 *
 * The table is the *only* source of external results for this leg. It answers by
 * `key` + `occurrence` of the actual fake launch - never by array position, task
 * text or a pattern - and every miss is a loud `TableLaunchError`:
 *
 * - a launch the table does not describe (a scenario typo);
 * - a second ask for an entry that was already consumed (the kernel should have
 *   reused the fingerprint instead);
 * - an entry nobody ever asked for, reported by `assertFullyConsumed()`;
 * - a malformed or duplicated entry, refused at construction.
 *
 * `completion` is the scenario's control over *when* the result arrives, not what
 * it is: `auto` answers at once, `gated` waits for `settle()`, and `pending`
 * never settles. A pending entry is neither a success nor a failure, so it stays
 * a never-settling promise until the run's own watchdog or abort ends it.
 */
export const TABLE_COMPLETIONS = ["auto", "gated", "pending"] as const;
export type TableCompletion = (typeof TABLE_COMPLETIONS)[number];

export interface TableEntry {
  /** Selector on the *actual* fake launch, exactly like the scenario contract. */
  readonly when: { readonly key: string; readonly occurrence?: number };
  /** Normal completion of the child sub-run, `ok: false` included. */
  readonly return?: LaunchChildResult;
  /** Launch rejection; only the plain `{ name, message }` shape is promised. */
  readonly throw?: { readonly name: string; readonly message: string };
  /** `auto` settles at once, `gated` waits for `settle`, `pending` never settles. */
  readonly completion?: TableCompletion;
  /** Scenario label carried with the result; never an error classifier. */
  readonly fault?: LaunchFault;
}

export class TableLaunchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TableLaunchError";
  }
}

interface TableRecord {
  readonly selector: string;
  readonly entry: TableEntry;
  readonly completion: TableCompletion;
  consumed: boolean;
  settled: boolean;
  readonly open: Promise<void>;
  readonly complete: () => void;
}

export interface TableLaunch {
  readonly launch: KernelLaunch;
  /** Every launch invocation the kernel made, in call order. */
  readonly requests: readonly LaunchRequest[];
  /** Selectors a launch consumed, in consumption order. */
  consumed(): readonly string[];
  /** Selectors no launch ever asked for: a scenario typo, reported at the end. */
  outstanding(): readonly string[];
  /** Gated selectors still waiting for their completion step. */
  waiting(): readonly string[];
  /** Completes a gated entry; the scenario's control step, not a wall clock. */
  settle(selector: string): void;
  /** Throws when any declared entry was never consumed. */
  assertFullyConsumed(): void;
}

function describe(record: TableRecord): string {
  return `'${record.selector}'`;
}

function selectorOf(entry: TableEntry): string {
  const occurrence = entry.when.occurrence ?? 1;
  if (typeof entry.when.key !== "string" || entry.when.key.trim() === "") {
    throw new TableLaunchError("a result table entry needs a non-empty string key in when.key");
  }
  if (!Number.isInteger(occurrence) || occurrence <= 0) {
    throw new TableLaunchError(`result table entry '${entry.when.key}' needs a positive integer occurrence, got ${String(entry.when.occurrence)}`);
  }
  return `${entry.when.key}@${occurrence}`;
}

function prepare(entries: readonly TableEntry[]): TableRecord[] {
  const records: TableRecord[] = [];
  for (const entry of entries) {
    const selector = selectorOf(entry);
    const hasReturn = Object.hasOwn(entry, "return");
    const hasThrow = Object.hasOwn(entry, "throw");
    if (hasReturn === hasThrow) {
      throw new TableLaunchError(`result table entry '${selector}' takes exactly one of return/throw, got ${hasReturn ? "both" : "neither"}`);
    }
    if (hasThrow && (typeof entry.throw?.name !== "string" || typeof entry.throw.message !== "string")) {
      throw new TableLaunchError(`result table entry '${selector}' must throw a plain { name, message } shape`);
    }
    if (records.some((record) => record.selector === selector)) {
      throw new TableLaunchError(`duplicate result table entry for '${selector}': matching is key + occurrence, so one entry answers one launch`);
    }
    let complete!: () => void;
    const open = new Promise<void>((resolve) => {
      complete = resolve;
    });
    records.push({ selector, entry, completion: entry.completion ?? "auto", consumed: false, settled: false, open, complete });
  }
  return records;
}

function settleRecord(record: TableRecord): void {
  record.settled = true;
  record.complete();
}

async function answer(record: TableRecord): Promise<LaunchOutcome> {
  if (record.completion === "gated") await record.open;
  const fault = record.entry.fault === undefined ? {} : { fault: record.entry.fault };
  if (record.completion === "pending") return { status: "pending", ...fault };
  if (Object.hasOwn(record.entry, "throw")) {
    const shape = record.entry.throw ?? { name: "Error", message: "rejected" };
    // The kernel converts a thrown launch into its own child failure, exactly like
    // a real launch rejection carrying this shape.
    throw Object.assign(new Error(shape.message), { name: shape.name });
  }
  return { status: "fulfilled", result: record.entry.return as LaunchChildResult, ...fault };
}

export function tableLaunch(entries: readonly TableEntry[]): TableLaunch {
  const records = prepare(entries);
  const requests: LaunchRequest[] = [];

  const find = (rawSelector: string): TableRecord => {
    // `"a"` is shorthand for the first occurrence, exactly like the scenario
    // contract's selector; `"a@2"` addresses a later actual launch.
    const selector = rawSelector.includes("@") ? rawSelector : `${rawSelector}@1`;
    const record = records.find((candidate) => candidate.selector === selector);
    if (record !== undefined) return record;
    const available = records.map(describe).join(", ");
    const from = selector === rawSelector ? "" : ` (from '${rawSelector}')`;
    throw new TableLaunchError(`no result table entry for '${selector}'${from}; available entries: ${available === "" ? "none" : available}`);
  };

  const launch: KernelLaunch = async (request) => {
    requests.push(request);
    const selector = `${request.key}@${request.occurrence}`;
    const record = find(selector);
    if (record.consumed) {
      throw new TableLaunchError(`result table entry '${selector}' was already consumed: a repeat launch means the kernel did not reuse the fingerprint, and the table cannot answer it twice`);
    }
    record.consumed = true;
    return answer(record);
  };

  return {
    launch,
    get requests() {
      return requests;
    },
    consumed: () => records.filter((record) => record.consumed).map((record) => record.selector),
    outstanding: () => records.filter((record) => !record.consumed).map((record) => record.selector),
    waiting: () => records.filter((record) => record.completion === "gated" && record.consumed && !record.settled).map((record) => record.selector),
    settle(selector) {
      const record = find(selector);
      if (record.completion !== "gated") {
        throw new TableLaunchError(`result table entry '${record.selector}' is not waiting for a completion step (completion: ${record.completion})`);
      }
      if (record.settled) throw new TableLaunchError(`result table entry '${record.selector}' is not waiting for a completion step (already settled)`);
      settleRecord(record);
    },
    assertFullyConsumed() {
      const outstanding = records.filter((record) => !record.consumed).map(describe).join(", ");
      if (outstanding !== "") throw new TableLaunchError(`result table entries were never consumed by any launch: ${outstanding}`);
    },
  };
}
