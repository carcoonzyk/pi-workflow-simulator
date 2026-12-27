import { isRecord } from "../../contracts/primitives.ts";
import { pointerJoin, validationIssue, type ValidationIssue } from "./issues.ts";

/**
 * Pure semantic invariants (contract #38 section 3).
 *
 * JSON Schema enforces shape; these four rules are relations between fields and
 * therefore live in a predicate over the already schema-valid document. Each one
 * closes a way a scenario could look green without saying anything:
 *
 * - repeated check names make `failedChecks` ambiguous;
 * - PASS with failures, or VIOLATION without, contradicts its own verdict;
 * - `failedChecks` naming an undeclared check is an unsatisfiable expectation;
 * - two result entries answering one `{key, occurrence}` is a dead entry.
 */
function checkNameIssues(document: Readonly<Record<string, unknown>>): ValidationIssue[] {
  const checks = Array.isArray(document["checks"]) ? document["checks"] : [];
  const issues: ValidationIssue[] = [];
  const names = new Set<string>();
  checks.forEach((check, index) => {
    const name = isRecord(check) ? check["name"] : undefined;
    if (typeof name !== "string") return;
    if (names.has(name)) {
      issues.push(validationIssue("duplicate-check-name", `check name ${JSON.stringify(name)} is already declared`, pointerJoin(pointerJoin("/checks", index), "name")));
      return;
    }
    names.add(name);
  });
  return issues;
}

function expectationIssues(document: Readonly<Record<string, unknown>>, knownChecks: ReadonlySet<string>): ValidationIssue[] {
  const expectation = document["expect"];
  if (!isRecord(expectation)) return [];
  const verdict = expectation["verdict"];
  const failed = Array.isArray(expectation["failedChecks"]) ? expectation["failedChecks"] : [];
  const pointer = "/expect/failedChecks";
  const issues: ValidationIssue[] = [];

  if (verdict === "VIOLATION" && failed.length === 0) {
    issues.push(validationIssue("expect-missing-failed-checks", "a VIOLATION expectation must name at least one failed check", pointer));
  }
  if (verdict !== "VIOLATION" && failed.length > 0) {
    issues.push(validationIssue("expect-unexpected-failed-checks", `a ${String(verdict)} expectation must have an empty failedChecks`, pointer));
  }

  const seen = new Set<string>();
  failed.forEach((name, index) => {
    if (typeof name !== "string") return;
    const failedPointer = pointerJoin(pointer, index);
    if (seen.has(name)) {
      issues.push(validationIssue("duplicate-failed-check", `${JSON.stringify(name)} is listed more than once`, failedPointer));
      return;
    }
    seen.add(name);
    if (!knownChecks.has(name)) {
      issues.push(validationIssue("unknown-failed-check", `${JSON.stringify(name)} is not a declared check`, failedPointer));
    }
  });
  return issues;
}

function selectorIssues(document: Readonly<Record<string, unknown>>): ValidationIssue[] {
  const results = Array.isArray(document["results"]) ? document["results"] : [];
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  results.forEach((entry, index) => {
    const when = isRecord(entry) ? entry["when"] : undefined;
    if (!isRecord(when)) return;
    const key = when["key"];
    if (typeof key !== "string") return;
    const occurrence = typeof when["occurrence"] === "number" ? when["occurrence"] : 1;
    const identity = `${key}\u0000${occurrence}`;
    if (seen.has(identity)) {
      issues.push(validationIssue("duplicate-selector", `result selector ${JSON.stringify(key)} occurrence ${occurrence} is answered twice`, pointerJoin(pointerJoin("/results", index), "when")));
      return;
    }
    seen.add(identity);
  });
  return issues;
}

function checkNames(document: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const checks = Array.isArray(document["checks"]) ? document["checks"] : [];
  const names = new Set<string>();
  for (const check of checks) {
    const name = isRecord(check) ? check["name"] : undefined;
    if (typeof name === "string") names.add(name);
  }
  return names;
}

/** All semantic refusals for one schema-accepted document; empty means accepted. */
export function scenarioSemanticIssues(document: unknown): readonly ValidationIssue[] {
  if (!isRecord(document)) return [];
  return [...checkNameIssues(document), ...expectationIssues(document, checkNames(document)), ...selectorIssues(document)];
}
