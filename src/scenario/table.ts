import type { ResultEntry, ResultSelector } from "../contracts/scenario.ts";
import { DEFAULT_OCCURRENCE } from "../contracts/scenario.ts";
import { isNonEmptyString, isRecord } from "../contracts/primitives.ts";
import { ScenarioTableError } from "./errors.ts";

/**
 * The scenario result table (design #3 section 1, design #4 section 2).
 *
 * Matching is `{ key, occurrence }` of the *actual* fake launch, never array
 * position, task text or a pattern. `consumed` is the one mutable field and it
 * is owned by the launch engine: a record answers exactly one launch, so a
 * second ask is a duplicate match rather than a second answer.
 */
export interface TableRecord {
  readonly selector: string;
  readonly key: string;
  readonly occurrence: number;
  readonly entry: ResultEntry;
  consumed: boolean;
}

export interface ResultTable {
  /** The live record (its `consumed` flag is engine-owned), or undefined. */
  find(selector: string): TableRecord | undefined;
  /** Live records in declaration order; the array is the table's own. */
  records(): readonly TableRecord[];
  /** Selectors no launch has consumed yet, in declaration order. */
  outstanding(): readonly string[];
  /** True when a control step references the selector, so it never auto-completes. */
  isControlled(selector: string): boolean;
}

/** Canonical `key@occurrence` spelling; a bare string selector is not accepted. */
export function selectorOf(selector: ResultSelector): string {
  if (!isRecord(selector)) {
    throw new ScenarioTableError("invalid-entry", "a selector must be a { key, occurrence } object");
  }
  const key: unknown = selector.key;
  if (!isNonEmptyString(key)) {
    throw new ScenarioTableError("invalid-entry", "a selector needs a non-empty string key");
  }
  const occurrence: unknown = selector.occurrence ?? DEFAULT_OCCURRENCE;
  if (typeof occurrence !== "number" || !Number.isInteger(occurrence) || occurrence <= 0) {
    throw new ScenarioTableError("invalid-entry", `selector '${key}' needs a positive integer occurrence, got ${String(occurrence)}`);
  }
  return `${key}@${occurrence}`;
}

function requireOneOfReturnOrThrow(entry: ResultEntry, selector: string): void {
  const hasReturn = Object.hasOwn(entry, "return");
  const hasThrow = Object.hasOwn(entry, "throw");
  if (hasReturn === hasThrow) {
    throw new ScenarioTableError(
      "invalid-entry",
      `result entry '${selector}' takes exactly one of return/throw, got ${hasReturn ? "both" : "neither"}`,
    );
  }
  if (!hasThrow) return;
  const thrown: unknown = entry.throw;
  if (!isRecord(thrown) || !isNonEmptyString(thrown["name"]) || typeof thrown["message"] !== "string") {
    throw new ScenarioTableError("invalid-entry", `result entry '${selector}' must throw a plain { name, message } shape`);
  }
}

export function createResultTable(entries: readonly ResultEntry[], controlled: ReadonlySet<string>): ResultTable {
  const records: TableRecord[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) throw new ScenarioTableError("invalid-entry", "every result entry must be an object");
    const selector = selectorOf(entry.when);
    requireOneOfReturnOrThrow(entry, selector);
    if (records.some((record) => record.selector === selector)) {
      throw new ScenarioTableError(
        "duplicate-entry",
        `duplicate result entry for '${selector}': matching is key + occurrence, so one entry answers one launch`,
      );
    }
    records.push({
      selector,
      key: entry.when.key,
      occurrence: entry.when.occurrence ?? DEFAULT_OCCURRENCE,
      entry,
      consumed: false,
    });
  }
  const index = new Map(records.map((record) => [record.selector, record]));
  return {
    find: (selector) => index.get(selector),
    records: () => records,
    outstanding: () => records.filter((record) => !record.consumed).map((record) => record.selector),
    isControlled: (selector) => controlled.has(selector),
  };
}
