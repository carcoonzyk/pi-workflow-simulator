import type { DraftRefusal, DraftRefusalCode, DraftResult } from "./types.ts";

/**
 * The three shapes every draft operation answers in (lifecycle #40 section 2).
 *
 * A refusal is a *value*: the author tool renders it, the tests name it, and a
 * thrown exception is reserved for the bug that means the writer itself is wrong.
 */
export function refusal(code: DraftRefusalCode, message: string, path = ""): DraftRefusal {
  return { code, message, path };
}

export function refused<T>(value: DraftRefusal): DraftResult<T> {
  return { ok: false, refusal: value };
}

export function granted<T>(value: T): DraftResult<T> {
  return { ok: true, value };
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** ENOENT is the one errno a layout treats as "nothing there yet", never as a failure. */
export function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}
