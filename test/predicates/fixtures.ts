/**
 * Fixtures for the versioned predicate registry (lane A2, pi-workflow-simulator#50).
 *
 * The harness runs the *real* pipeline - `compileChecks` then `evaluateChecks` -
 * so a predicate test proves the path a scenario will take, not a private
 * function call. `call()` builds a `CallProjection` with kernel defaults
 * (pending means no settlement event), and every assertion goes through
 * `passed`/`failure`, which refuse the wrong status instead of coercing it.
 */
import assert from "node:assert/strict";
import type { CallProjection, ScenarioResultView } from "../../src/contracts/scenario.ts";
import type { PredicateEvidence } from "../../src/predicates/index.ts";
import type { PredicateCheckRecord, PredicateId, PredicateParamMap, ReusedRawCall } from "../../src/predicates/types.ts";
import { compileChecks, evaluateChecks } from "../../src/predicates/index.ts";
import type { CheckSpec } from "../../src/predicates/types.ts";

export interface CallSpec {
  readonly key: string;
  readonly occurrence?: number;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly openedAt?: number;
  readonly settledAt?: number | null;
  readonly outcome?: "fulfilled" | "rejected" | "pending";
  readonly result?: unknown;
  readonly callId?: string;
}

/** One actual launch with the kernel's own defaults. */
export function call(spec: CallSpec): CallProjection {
  const openedAt = spec.openedAt ?? 1;
  const settledAt = spec.settledAt === undefined ? openedAt + 1 : spec.settledAt;
  const outcome = spec.outcome ?? (settledAt === null ? "pending" : "fulfilled");
  const occurrence = spec.occurrence ?? 1;
  const result = spec.result === undefined && outcome === "fulfilled" ? { ok: true, output: "" } : spec.result;
  return {
    callId: spec.callId ?? `call-${spec.key}-${occurrence}`,
    key: spec.key,
    occurrence,
    params: spec.params ?? {},
    openedAt,
    settledAt,
    outcome,
    ...(result === undefined ? {} : { result }),
  };
}

export function completed(value?: unknown): ScenarioResultView {
  return value === undefined ? { outcome: "completed" } : { outcome: "completed", value };
}

export function rejectedResult(message = "target threw"): ScenarioResultView {
  return { outcome: "rejected", error: { name: "Error", message } };
}

export function evidenceOf(input: {
  readonly calls?: readonly CallProjection[];
  readonly result?: ScenarioResultView;
  readonly reuses?: readonly ReusedRawCall[];
}): PredicateEvidence {
  return {
    calls: input.calls ?? [],
    result: input.result ?? completed(),
    ...(input.reuses === undefined ? {} : { reuses: input.reuses }),
  };
}

/** Compile one check and evaluate it; a fixture that does not compile is a test bug. */
export function runCheck<K extends PredicateId>(
  predicate: K,
  params: PredicateParamMap[K],
  evidence: PredicateEvidence,
): PredicateCheckRecord {
  // The generic `K` keeps every call site's params checked against `PredicateParamMap`;
  // `CheckSpec` is the union form of the same correspondence, which TypeScript
  // cannot re-derive from an unresolved `K`.
  const spec = { id: "check", predicate, params } as CheckSpec;
  const compiled = compileChecks([spec]);
  if (!compiled.ok) {
    assert.fail(`fixture params for ${predicate} must compile, got: ${JSON.stringify(compiled.issues)}`);
  }
  const [record] = evaluateChecks(compiled.checks, evidence);
  assert.ok(record !== undefined, "one compiled check must yield exactly one record");
  assert.equal(record.predicate, predicate, "the record must carry the predicate identity it was compiled from");
  return record;
}

/** The check passed; anything else fails the test with the record's own message. */
export function passed(record: PredicateCheckRecord, note?: string): void {
  const context = note === undefined ? "" : `${note}: `;
  assert.equal(record.status, "passed", `${context}expected a passed check, saw ${record.status}: ${record.message ?? ""}`);
}

/**
 * The check *failed* (not errored) and the message is returned, so the caller can
 * assert the mechanism it names.
 */
export function failure(record: PredicateCheckRecord): string {
  assert.equal(record.status, "failed", `expected a failed check, saw ${record.status}: ${record.message ?? ""}`);
  return record.message ?? "";
}

/** A launch whose `task` is the given value, so non-string tasks stay expressible. */
export function launchedWithTask(key: string, task: unknown, extra: Readonly<Record<string, unknown>> = {}): CallProjection {
  return call({ key, params: { task, ...extra }, openedAt: 1, settledAt: 2 });
}
