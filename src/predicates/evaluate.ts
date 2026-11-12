/**
 * Evaluation: every compiled check runs, in authored order, and evidence problems
 * stay distinguishable from evaluator faults (#39 Q5, Resolution section 4).
 *
 * - the predicate answered `{ ok: false }` -> `failed` (a violated invariant);
 * - the predicate *threw* -> `error` (the registry or the evaluator is broken,
 *   which is an internal defect, not an incident);
 * - a failure never stops the remaining checks, because a report that shows only
 *   its first problem hides the rest of the evidence.
 *
 * Messages are bounded here as a second line of defence: predicates already avoid
 * dumping evidence, and nothing that reaches a report may grow with trace size.
 */
import type { PredicateCheckRecord, PredicateEvidence, PredicateVerdict } from "./types.ts";
import type { CompiledCheck } from "./compile.ts";

/** Upper bound for a record message; longer text is truncated, never dropped. */
export const CHECK_MESSAGE_LIMIT = 400;

function bounded(text: string): string {
  return text.length <= CHECK_MESSAGE_LIMIT ? text : `${text.slice(0, CHECK_MESSAGE_LIMIT)}...`;
}

function faultMessage(predicate: string, error: unknown): string {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return bounded(`predicate ${predicate} faulted internally (a registry/evaluator defect, not a scenario failure): ${detail}`);
}

/** Runs every check and returns one record per check, in authored order. */
export function evaluateChecks(
  checks: readonly CompiledCheck[],
  evidence: PredicateEvidence,
): readonly PredicateCheckRecord[] {
  const records: PredicateCheckRecord[] = [];
  checks.forEach((check, index) => {
    let verdict: PredicateVerdict;
    try {
      // Compiled params are the predicate's own type by construction (compile.ts).
      const evaluate = check.spec.evaluate as (params: unknown, value: PredicateEvidence) => PredicateVerdict;
      verdict = evaluate(check.params, evidence);
    } catch (error) {
      records.push({
        checkId: check.checkId,
        predicate: check.predicate,
        status: "error",
        message: faultMessage(check.predicate, error),
        locator: { kind: "check", index },
      });
      return;
    }
    if (verdict.ok) {
      records.push({ checkId: check.checkId, predicate: check.predicate, status: "passed" });
      return;
    }
    records.push({
      checkId: check.checkId,
      predicate: check.predicate,
      status: "failed",
      message: bounded(verdict.message),
      locator: verdict.locator,
    });
  });
  return records;
}
