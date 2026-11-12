/**
 * Check compilation: the only path from authored data to a runnable check
 * (#39 Q5/Q9, Resolution section 4).
 *
 * Everything a scenario can get wrong about a check is refused *here*, before any
 * evidence is read, and every refusal names the check index, the predicate text
 * the scenario wrote, and the offending field path:
 *
 * - unknown predicate or version -> `unknown-predicate` / `unknown-version`;
 * - params that do not match the predicate's schema -> `invalid-params`;
 * - two checks sharing an ID -> `duplicate-check-id`.
 *
 * Compilation is atomic: a single issue means no checks are returned at all, so a
 * caller can never evaluate a half-compiled list. Invalid params are a *preflight*
 * refusal (exit 2 for a scenario), never a check record.
 */
import type { CheckSpec, PredicateId, PredicateParamMap } from "./types.ts";
import type { ParamIssue } from "./schema.ts";
import { validateToSchema } from "./schema.ts";
import { isRecord } from "../contracts/primitives.ts";
import { PREDICATE_REGISTRY, type PredicateRegistry, type PredicateSpec } from "./registry.ts";

export type CompileIssueCode = "unknown-predicate" | "unknown-version" | "invalid-params" | "duplicate-check-id" | "invalid-check";

/** One refusal, addressed to the authored check that caused it. */
export interface CompileIssue {
  /** Index in the authored `checks` array; `-1` when the array itself is wrong. */
  readonly checkIndex: number;
  /** Authored or derived check ID, null when the record is not even a record. */
  readonly checkId: string | null;
  /** Predicate text exactly as authored, so the message is searchable in the JSON. */
  readonly predicate: string;
  readonly code: CompileIssueCode;
  /** `params`-relative field path, empty for a whole-record refusal. */
  readonly path: string;
  readonly message: string;
}

/** A check that passed the registry, the schema and the ID census. */
export interface CompiledCheck {
  readonly checkId: string;
  readonly predicate: PredicateId;
  readonly params: PredicateParamMap[PredicateId];
  readonly spec: PredicateSpec;
}

export type CompileResult =
  | { readonly ok: true; readonly checks: readonly CompiledCheck[] }
  | { readonly ok: false; readonly issues: readonly CompileIssue[] };

function describeTypes(value: unknown): string {
  if (Array.isArray(value)) return "an array";
  if (value === null) return "null";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}

function paramIssuesOf(issue: ParamIssue): CompileIssue["path"] {
  return issue.path;
}

/** Refiners see already schema-valid params; the cast is the single place that fact is used. */
function refineIssues(spec: PredicateSpec, params: unknown): readonly ParamIssue[] {
  if (spec.refine === undefined) return [];
  return (spec.refine as (value: unknown) => readonly ParamIssue[])(params);
}

/**
 * The untyped entry point: JSON (or anything else) in, compiled checks or named
 * issues out. This is what a scenario loader calls.
 */
export function compileCheckSpecs(input: unknown, registry: PredicateRegistry = PREDICATE_REGISTRY): CompileResult {
  if (!Array.isArray(input)) {
    return {
      ok: false,
      issues: [
        {
          checkIndex: -1,
          checkId: null,
          predicate: "",
          code: "invalid-check",
          path: "",
          message: `checks must be an array of { id?, predicate, params } records, saw ${describeTypes(input)}`,
        },
      ],
    };
  }

  const issues: CompileIssue[] = [];
  const checks: CompiledCheck[] = [];
  const seen = new Map<string, number>();

  input.forEach((raw, checkIndex) => {
    const fallbackId = `check-${checkIndex + 1}`;
    if (!isRecord(raw)) {
      issues.push({
        checkIndex,
        checkId: null,
        predicate: "",
        code: "invalid-check",
        path: "",
        message: `check must be an object with { id?, predicate, params }, saw ${describeTypes(raw)}`,
      });
      return;
    }
    const authoredId = raw["id"];
    if (authoredId !== undefined && (typeof authoredId !== "string" || authoredId.trim() === "")) {
      issues.push({
        checkIndex,
        checkId: null,
        predicate: typeof raw["predicate"] === "string" ? raw["predicate"] : "",
        code: "invalid-check",
        path: "id",
        message: `check id must be a non-empty string when present, saw ${describeTypes(authoredId)}`,
      });
      return;
    }
    const checkId = typeof authoredId === "string" ? authoredId : fallbackId;
    const prior = seen.get(checkId);
    if (prior !== undefined) {
      issues.push({
        checkIndex,
        checkId,
        predicate: typeof raw["predicate"] === "string" ? raw["predicate"] : "",
        code: "duplicate-check-id",
        path: "id",
        message: `check id '${checkId}' is already used by check #${prior + 1}; a check record must be addressable`,
      });
      return;
    }
    seen.set(checkId, checkIndex);

    const predicate = raw["predicate"];
    if (typeof predicate !== "string") {
      issues.push({
        checkIndex,
        checkId,
        predicate: "",
        code: "invalid-check",
        path: "predicate",
        message: `check predicate must be a string ID@version, saw ${describeTypes(predicate)}`,
      });
      return;
    }
    const found = registry.lookup(predicate);
    if (!found.ok) {
      issues.push({ checkIndex, checkId, predicate, code: found.code, path: "predicate", message: found.message });
      return;
    }

    const params = raw["params"];
    const schemaIssues = validateToSchema(found.spec.params, params, "");
    if (schemaIssues.length > 0) {
      for (const issue of schemaIssues) {
        issues.push({
          checkIndex,
          checkId,
          predicate,
          code: "invalid-params",
          path: paramIssuesOf(issue),
          message: `${predicate} params${issue.path === "" ? "" : `.${issue.path}`}: ${issue.message}`,
        });
      }
      return;
    }
    for (const issue of refineIssues(found.spec, params)) {
      issues.push({
        checkIndex,
        checkId,
        predicate,
        code: "invalid-params",
        path: issue.path,
        message: `${predicate} params${issue.path === "" ? "" : `.${issue.path}`}: ${issue.message}`,
      });
    }
    if (issues.length > 0) return;

    checks.push({ checkId, predicate: found.id, params: params as PredicateParamMap[PredicateId], spec: found.spec });
  });

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, checks };
}

/** Typed entry point for in-repo callers and tests; the same engine behind it. */
export function compileChecks(specs: readonly CheckSpec[], registry: PredicateRegistry = PREDICATE_REGISTRY): CompileResult {
  return compileCheckSpecs(specs, registry);
}
