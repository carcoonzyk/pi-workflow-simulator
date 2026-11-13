/**
 * Fixtures for the versioned predicate registry (lane A2, pi-workflow-simulator#50).
 *
 * The harness runs the *real* pipeline - `compileJsonChecks` then `runChecks`, the two
 * modules the scenario runner itself calls - so a predicate test proves the path a
 * scenario takes, not a private function call. Before pi-workflow-simulator#95 it ran
 * the registry's own record evaluator, which no production caller ever used; the
 * assertion harness now goes through the same bridge the CLI does.
 *
 * `call()` builds a `CallProjection` with kernel defaults (pending means no
 * settlement event), and every assertion goes through `passed`/`failure`, which refuse
 * the wrong status instead of coercing it.
 */
import assert from "node:assert/strict";
import type { CallProjection, CheckRecord, ScenarioResultView } from "../../src/contracts/scenario.ts";
import type { PredicateEvidence } from "../../src/predicates/index.ts";
import type { PredicateId, PredicateParamMap } from "../../src/predicates/types.ts";
import { runChecks } from "../../src/scenario/checks.ts";
import { compileJsonChecks } from "../../src/scenario/compile/checks.ts";

/**
 * The element of `PredicateEvidence.reuses`. Derived instead of imported: the alias
 * was exported only for this fixture (pi-workflow-simulator#95 wave 8).
 */
type ReusedRawCall = NonNullable<PredicateEvidence["reuses"]>[number];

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

/**
 * Compile one check and run it through the live bridge; a fixture that does not
 * compile is a test bug.
 *
 * `runChecks` is async and classifies a thrown `AssertionError` as `failed` and any
 * other throw as `error`, which is the split every predicate test asserts.
 */
export async function runCheck<K extends PredicateId>(
  predicate: K,
  params: PredicateParamMap[K],
  evidence: PredicateEvidence,
): Promise<CheckRecord> {
  const compiled = compileJsonChecks([{ name: "check", predicate: predicate as string, with: params as Readonly<Record<string, unknown>> }]);
  if (!compiled.ok) {
    assert.fail(`fixture params for ${predicate} must compile, got: ${JSON.stringify(compiled.issues)}`);
  }
  const [record] = await runChecks(compiled.compiled.checks, { calls: evidence.calls, result: evidence.result });
  assert.ok(record !== undefined, "one compiled check must yield exactly one record");
  assert.equal(record.name, "check");
  return record;
}

/** The check passed; anything else fails the test with the record's own message. */
export function passed(record: CheckRecord, note?: string): void {
  const context = note === undefined ? "" : `${note}: `;
  assert.equal(record.status, "passed", `${context}expected a passed check, saw ${record.status}: ${record.message ?? ""}`);
}

/**
 * The check *failed* (not errored) and the message is returned, so the caller can
 * assert the mechanism it names.
 */
export function failure(record: CheckRecord): string {
  assert.equal(record.status, "failed", `expected a failed check, saw ${record.status}: ${record.message ?? ""}`);
  return record.message ?? "";
}

/** A launch whose `task` is the given value, so non-string tasks stay expressible. */
export function launchedWithTask(key: string, task: unknown, extra: Readonly<Record<string, unknown>> = {}): CallProjection {
  return call({ key, params: { task, ...extra }, openedAt: 1, settledAt: 2 });
}
