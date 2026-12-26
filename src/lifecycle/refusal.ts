import type { LifecycleRefusal, LifecycleRefusalCode, LifecycleResult } from "./types.ts";

/**
 * The two shapes every lifecycle operation answers in.
 *
 * A refusal is a value: the CLI renders it, the tests name it, and a thrown
 * exception stays reserved for the bug that means the gate itself is wrong.
 */
export function refusal(code: LifecycleRefusalCode, message: string, path = ""): LifecycleRefusal {
  return { code, message, path };
}

export function refused<T>(value: LifecycleRefusal): LifecycleResult<T> {
  return { ok: false, refusal: value };
}

export function granted<T>(value: T): LifecycleResult<T> {
  return { ok: true, value };
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
