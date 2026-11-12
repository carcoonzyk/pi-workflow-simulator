import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Ajv2020, type AjvErrorObject } from "./deps.ts";
import { pointerJoin, validationIssue, type ValidationIssue } from "./issues.ts";
import type { JsonScenarioSourceKind } from "./types.ts";

/**
 * Schema profile compilation (contract #38 section 1, research #41).
 *
 * draft and catalog share `schema.base` and close their own root with
 * `unevaluatedProperties: false`; a nested one would not see the sibling
 * `allOf` annotations (research #41 measured that false positive). Only the
 * *compiled* schema is cached, keyed by the sha256 of the exact schema bytes:
 * scenario documents, parse trees and predicate specs are never cached, so a
 * changed file is read again on the next load (identity #42 section 5).
 */
const SCHEMA_ROOT = new URL("../../../schemas/v2/", import.meta.url);

const SCHEMA_FILES = {
  base: "scenario.base.schema.json",
  draft: "scenario.draft.schema.json",
  catalog: "scenario.catalog.schema.json",
} as const;

export interface CompiledScenarioSchema {
  readonly sourceKind: JsonScenarioSourceKind;
  /** sha256 over the exact base + profile bytes this validator was compiled from. */
  readonly digest: string;
  readonly validate: (document: unknown) => boolean;
  readonly errors: () => readonly AjvErrorObject[] | null;
}

const CACHE = new Map<string, CompiledScenarioSchema>();

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function readSchema(fileName: string): Buffer {
  return readFileSync(new URL(fileName, SCHEMA_ROOT));
}

/** The content address of one profile: base bytes and profile bytes, in that order. */
export function scenarioSchemaSha256(sourceKind: JsonScenarioSourceKind): string {
  const base = readSchema(SCHEMA_FILES.base);
  const profile = readSchema(SCHEMA_FILES[sourceKind]);
  return sha256(Buffer.concat([base, Buffer.from("\n", "utf8"), profile]));
}

function parseSchema(fileName: string, bytes: Uint8Array): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8")) as Record<string, unknown>;
  } catch (error) {
    // A malformed schema file is a repository defect, not a scenario refusal:
    // it must be loud, because silently degrading would accept every document.
    throw new Error(`schemas/v2/${fileName} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function compile(sourceKind: JsonScenarioSourceKind, baseBytes: Uint8Array, profileBytes: Uint8Array, digest: string): CompiledScenarioSchema {
  const base = parseSchema(SCHEMA_FILES.base, baseBytes);
  const profile = parseSchema(SCHEMA_FILES[sourceKind], profileBytes);
  // strict: a typo in a schema keyword must fail the build, not silently widen
  // the contract. logger:false keeps Ajv's warnings off stdout; misconfigurations
  // still throw.
  const ajv = new Ajv2020({ allErrors: true, strict: true, verbose: false, logger: false });
  ajv.addSchema(base);
  const validateFunction = ajv.compile(profile);
  return {
    sourceKind,
    digest,
    validate: (document: unknown) => validateFunction(document) === true,
    errors: () => validateFunction.errors ?? null,
  };
}

/** Returns the compiled validator for one profile, compiling once per content sha. */
export function compileScenarioSchema(sourceKind: JsonScenarioSourceKind): CompiledScenarioSchema {
  const baseBytes = readSchema(SCHEMA_FILES.base);
  const profileBytes = readSchema(SCHEMA_FILES[sourceKind]);
  const digest = sha256(Buffer.concat([baseBytes, Buffer.from("\n", "utf8"), profileBytes]));
  const cached = CACHE.get(digest);
  if (cached !== undefined) return cached;
  const compiled = compile(sourceKind, baseBytes, profileBytes, digest);
  CACHE.set(digest, compiled);
  return compiled;
}

/** Drops every compiled schema; used by tests that must observe a fresh compile. */
export function clearScenarioSchemaCache(): void {
  CACHE.clear();
}

/** Keywords whose own error is only the wrapper around more precise child errors. */
const WRAPPER_KEYWORDS = new Set(["oneOf", "anyOf", "if"]);

function isAtOrBelow(candidate: string, pointer: string): boolean {
  return candidate === pointer || candidate.startsWith(`${pointer}/`);
}

/** `oneOf` that failed because *several* branches matched: the union itself is the offense. */
function isAmbiguousUnion(error: AjvErrorObject): boolean {
  if (error.keyword !== "oneOf") return false;
  const passing = (error.params as Readonly<Record<string, unknown>>)["passingSchemas"];
  return Array.isArray(passing) && passing.length > 1;
}

/**
 * Prunes wrapper errors so one broken spot yields one actionable issue.
 *
 * - A union that matched several branches keeps its own error and drops the
 *   branch-required noise: "takes exactly one action" is the real offense, not
 *   "timeout is required" (which is true of a different branch).
 * - A union that matched nothing keeps its child errors (they name the fields)
 *   and drops its own "must match" wrapper.
 */
function pruneWrapperErrors(errors: readonly AjvErrorObject[]): readonly AjvErrorObject[] {
  const ambiguous = errors.filter(isAmbiguousUnion);
  return errors.filter((error) => {
    if (WRAPPER_KEYWORDS.has(error.keyword)) {
      if (isAmbiguousUnion(error)) return true;
      return !errors.some(
        (other) =>
          other !== error &&
          isAtOrBelow(other.instancePath, error.instancePath) &&
          other.schemaPath.startsWith(`${error.schemaPath}/`),
      );
    }
    return !ambiguous.some(
      (wrapper) => isAtOrBelow(error.instancePath, wrapper.instancePath) && error.schemaPath.startsWith(`${wrapper.schemaPath}/`),
    );
  });
}

function paramString(error: AjvErrorObject, key: string): string {
  const params = error.params as Readonly<Record<string, unknown>>;
  const value = params[key];
  return typeof value === "string" ? value : "";
}

function errorPointer(error: AjvErrorObject): string {
  const base = error.instancePath;
  if (error.keyword === "required") return pointerJoin(base, paramString(error, "missingProperty"));
  if (error.keyword === "unevaluatedProperties") return pointerJoin(base, paramString(error, "unevaluatedProperty"));
  if (error.keyword === "additionalProperties") return pointerJoin(base, paramString(error, "additionalProperty"));
  return base;
}

function errorMessage(error: AjvErrorObject): string {
  const params = error.params as Readonly<Record<string, unknown>>;
  switch (error.keyword) {
    case "required":
      return `must have required property ${JSON.stringify(paramString(error, "missingProperty"))}`;
    case "unevaluatedProperties":
    case "additionalProperties":
      return `must not have property ${JSON.stringify(paramString(error, error.keyword === "unevaluatedProperties" ? "unevaluatedProperty" : "additionalProperty"))}`;
    case "false schema":
      return "must not be present for this document shape";
    case "type":
      return `must be ${paramString(error, "type")}`;
    case "const":
      return `must be ${JSON.stringify(params["allowedValue"])}`;
    case "enum":
      return `must be one of ${JSON.stringify(params["allowedValues"])}`;
    case "pattern":
      return `must match ${String(params["pattern"])}`;
    case "minimum":
      return `must be >= ${String(params["limit"])}`;
    case "minItems":
      return `must have at least ${String(params["limit"])} item(s)`;
    case "minLength":
      return `must be at least ${String(params["limit"])} characters`;
    case "oneOf":
      return "must match exactly one of the allowed shapes";
    case "anyOf":
      return "must match at least one of the allowed shapes";
    default:
      return error.message ?? "violates the schema";
  }
}

function errorCode(error: AjvErrorObject): ValidationIssue["code"] {
  switch (error.keyword) {
    case "required":
      return "missing-required";
    case "unevaluatedProperties":
    case "additionalProperties":
    case "false schema":
      return "unknown-field";
    case "type":
      return "invalid-type";
    case "const":
    case "enum":
    case "pattern":
    case "minimum":
    case "minItems":
    case "minLength":
    case "oneOf":
    case "anyOf":
      return "invalid-value";
    default:
      return "schema-violation";
  }
}

/** Turns Ajv errors into the stable issue vocabulary, one issue per offending location. */
export function schemaValidationIssues(errors: readonly AjvErrorObject[]): readonly ValidationIssue[] {
  const precise = pruneWrapperErrors(errors);
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const error of precise) {
    const issue = validationIssue(errorCode(error), errorMessage(error), errorPointer(error), { schemaPath: error.schemaPath });
    const identity = `${issue.code}|${issue.pointer}|${issue.message}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    issues.push(issue);
  }
  return issues;
}

/** Validates one schema-accepted document; an empty list means the profile accepted it. */
export function validateDocumentAgainstProfile(sourceKind: JsonScenarioSourceKind, document: unknown): readonly ValidationIssue[] {
  const schema = compileScenarioSchema(sourceKind);
  if (schema.validate(document)) return [];
  return schemaValidationIssues(schema.errors() ?? []);
}
