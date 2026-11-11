/**
 * Result and dispatch predicates: `result.field`, `dispatch.shape`,
 * `output.bindings` (#39 Q7).
 *
 * These read the *ends* of the run: what the target returned, what every launch
 * put in its params, and what every launch reported as its output binding. The
 * output rule is lexical only - a non-empty absolute path, unique after
 * normalization - because the simulator never touches a real filesystem.
 *
 * An empty evidence set is a *failure* for the two "every launch" predicates:
 * a check that passes because nothing ran would hide a scenario that never
 * dispatched (the same stance the R6 declaration check takes on phantom entries).
 */
import type { DispatchShapeParams, OutputBindingsParams, PredicateEvidence, PredicateVerdict, PredicateSpecOf, ResultFieldParams } from "../types.ts";
import type { ParamIssue, SchemaNode } from "../schema.ts";
import { assertionIssues, evaluateFieldAssertion } from "../field-assertion.ts";
import { callLabel, describeValue, isAbsolutePosixPath, normalizeOutputPath, preview, readOutput } from "../evidence.ts";
import { fieldAssertionObject } from "../schema-parts.ts";

const RESULT_FIELD_SCHEMA = fieldAssertionObject({}, []);

const DISPATCH_SCHEMA: SchemaNode = {
  kind: "object",
  properties: {
    task: { kind: "literal", allowed: ["non-empty-string"] },
    forbidParams: { kind: "array", items: { kind: "string", nonEmpty: true, maxLength: 512 }, maxItems: 32 },
  },
  required: ["task", "forbidParams"],
};

const OUTPUT_BINDINGS_SCHEMA: SchemaNode = {
  kind: "object",
  properties: {
    expected: { kind: "array", items: { kind: "string", nonEmpty: true, maxLength: 1024 }, maxItems: 64 },
  },
  required: [],
};

function outputBindingsRefine(params: OutputBindingsParams): readonly ParamIssue[] {
  const expected = params.expected ?? [];
  const issues: ParamIssue[] = [];
  expected.forEach((entry, index) => {
    if (!isAbsolutePosixPath(entry)) {
      issues.push({
        path: `expected[${index}]`,
        code: "not-allowed-value",
        message: "expected output bindings must be absolute paths; output normalization never invents a root",
      });
    }
  });
  return issues;
}

function joined(problems: readonly string[]): PredicateVerdict {
  if (problems.length === 0) return { ok: true };
  const shown = problems.slice(0, 4).join("; ");
  const rest = problems.length > 4 ? ` (+${problems.length - 4} more)` : "";
  return { ok: false, message: `${shown}${rest}`, locator: { kind: "result" } };
}

export const RESULT_FIELD_SPEC = {
  name: "result.field",
  version: 1,
  summary: "a FieldAssertion over the target's returned value",
  params: RESULT_FIELD_SCHEMA,
  refine: (params: ResultFieldParams) => assertionIssues("", params),
  evaluate: (params: ResultFieldParams, evidence: PredicateEvidence): PredicateVerdict => {
    const locator = { kind: "result" as const, path: params.path };
    const value = evidence.result.value;
    if (value === undefined) {
      // A rejected run has no return value at all; only `absent` is honest there.
      if (params.op === "absent") return { ok: true };
      return {
        ok: false,
        message: `the run produced no result value (outcome ${evidence.result.outcome}), so path '${params.path}' cannot be asserted`,
        locator,
      };
    }
    const outcome = evaluateFieldAssertion(params, value);
    if (outcome.ok) return { ok: true };
    return { ok: false, message: `result value: ${outcome.message}`, locator };
  },
} satisfies PredicateSpecOf<"result.field@1">;

export const DISPATCH_SHAPE_SPEC = {
  name: "dispatch.shape",
  version: 1,
  summary: "every launch carries a non-empty task and none of the forbidden params",
  params: DISPATCH_SCHEMA,
  evaluate: (params: DispatchShapeParams, evidence: PredicateEvidence): PredicateVerdict => {
    if (evidence.calls.length === 0) {
      return {
        ok: false,
        message: "no launches were recorded, so dispatch.shape has no evidence; a vacuous pass would hide a scenario that never dispatched",
        locator: { kind: "launch" },
      };
    }
    const problems: string[] = [];
    for (const call of evidence.calls) {
      const task = call.params["task"];
      if (typeof task !== "string" || task.trim() === "") {
        problems.push(`${callLabel(call)}: task is ${describeValue(task)}, not a non-empty string`);
      }
      for (const key of params.forbidParams) {
        if (Object.hasOwn(call.params, key)) problems.push(`${callLabel(call)}: carries the forbidden param '${key}'`);
      }
    }
    return joined(problems);
  },
} satisfies PredicateSpecOf<"dispatch.shape@1">;

export const OUTPUT_BINDINGS_SPEC = {
  name: "output.bindings",
  version: 1,
  summary: "launch outputs are non-empty absolute paths, unique after lexical normalization",
  params: OUTPUT_BINDINGS_SCHEMA,
  refine: outputBindingsRefine,
  evaluate: (params: OutputBindingsParams, evidence: PredicateEvidence): PredicateVerdict => {
    if (evidence.calls.length === 0) {
      return {
        ok: false,
        message: "no launches were recorded, so output.bindings has no evidence; a vacuous pass would hide a scenario that never dispatched",
        locator: { kind: "launch" },
      };
    }
    const problems: string[] = [];
    const bindings: { readonly label: string; readonly path: string }[] = [];
    for (const call of evidence.calls) {
      const read = readOutput(call);
      if (!read.ok) {
        problems.push(read.message);
        continue;
      }
      const raw = read.value;
      if (raw.trim() === "") {
        problems.push(`${callLabel(call)}: output is empty; a binding must name a path`);
        continue;
      }
      if (!isAbsolutePosixPath(raw)) {
        problems.push(`${callLabel(call)}: output ${preview(raw)} is not an absolute path`);
        continue;
      }
      const normalized = normalizeOutputPath(raw);
      const prior = bindings.find((binding) => binding.path === normalized);
      if (prior !== undefined) {
        problems.push(`${callLabel(call)}: output ${preview(normalized)} is a duplicate binding of ${prior.label} after normalization; two launches cannot share one output`);
        continue;
      }
      bindings.push({ label: callLabel(call), path: normalized });
    }
    const normalized = bindings.map((binding) => binding.path);
    if (params.expected !== undefined) {
      const expected = [...params.expected];
      const total = Math.max(expected.length, normalized.length);
      const mismatches: string[] = [];
      for (let index = 0; index < total; index += 1) {
        const want = expected[index];
        const got = normalized[index];
        if (want === got) continue;
        mismatches.push(`index ${index}: expected ${want ?? "nothing"}, the run bound ${got ?? "nothing"}`);
      }
      if (mismatches.length > 0) {
        problems.push(`output bindings ${preview(normalized)} do not match the expected ${preview(expected)}: ${mismatches.slice(0, 4).join("; ")}`);
      }
    }
    return joined(problems);
  },
} satisfies PredicateSpecOf<"output.bindings@1">;

export const RESULT_FACT_SPECS = [RESULT_FIELD_SPEC, DISPATCH_SHAPE_SPEC, OUTPUT_BINDINGS_SPEC];
