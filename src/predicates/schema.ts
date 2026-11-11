/**
 * The runtime mirror of {@link PredicateParamMap}.
 *
 * A tiny, closed schema language: no $ref, no regex, no coercion. It exists so
 * the *same* params contract can reject JSON input at compile time with a named
 * field path instead of failing later inside an evaluator (#39 Q5: invalid params
 * are a preflight refusal, evidence problems are check failures).
 *
 * Rendering a schema is canonical and stable (`canonicalJson`), because the
 * registry digest is computed over it (`registry.ts`). Object schemas are strict:
 * an unknown key is an `unexpected-property` refusal, which is what keeps a
 * typo like `keyprefix` from being ignored.
 */
import { isRecord } from "../contracts/primitives.ts";

export type ParamIssueCode =
  | "missing-required"
  | "unexpected-property"
  | "wrong-type"
  | "empty-string"
  | "too-long"
  | "too-few-items"
  | "too-many-items"
  | "not-allowed-value"
  | "out-of-range"
  | "not-json"
  | "path-syntax";

/** One compile-time refusal, addressed by a path relative to the check's params. */
export interface ParamIssue {
  readonly path: string;
  readonly code: ParamIssueCode;
  readonly message: string;
}

export type SchemaNode =
  | { readonly kind: "string"; readonly nonEmpty?: boolean; readonly maxLength?: number }
  | { readonly kind: "integer"; readonly min?: number; readonly max?: number }
  | { readonly kind: "literal"; readonly allowed: readonly (string | number | boolean)[] }
  | { readonly kind: "json" }
  | { readonly kind: "array"; readonly items: SchemaNode; readonly minItems?: number; readonly maxItems?: number }
  | {
      readonly kind: "object";
      readonly properties: Readonly<Record<string, SchemaNode>>;
      readonly required: readonly string[];
    }
  | { readonly kind: "union"; readonly variants: readonly SchemaNode[] };

/** Path helper: `params`-relative prop path, so issues never collide across nesting. */
export function childPath(parent: string, key: string): string {
  return parent === "" ? key : `${parent}.${key}`;
}

export function indexPath(parent: string, index: number): string {
  return `${parent}[${index}]`;
}

/** True for values JSON itself can carry; `expected` accepts exactly these. */
export function isJsonValue(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (isRecord(value)) return Object.values(value).every(isJsonValue);
  return false;
}

/** Short shape description for a refusal message; never the value itself. */
function describeShape(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "string") return "a string";
  if (typeof value === "number") return "a number";
  if (typeof value === "boolean") return "a boolean";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}

function issue(path: string, code: ParamIssueCode, message: string): ParamIssue {
  return { path, code, message };
}

function validateString(schema: Extract<SchemaNode, { kind: "string" }>, value: unknown, path: string): readonly ParamIssue[] {
  if (typeof value !== "string") return [issue(path, "wrong-type", `must be a string, saw ${describeShape(value)}`)];
  const issues: ParamIssue[] = [];
  if (schema.nonEmpty === true && value.trim() === "") issues.push(issue(path, "empty-string", "must be a non-empty string"));
  if (schema.maxLength !== undefined && value.length > schema.maxLength) {
    issues.push(issue(path, "too-long", `must be at most ${schema.maxLength} characters, saw ${value.length}`));
  }
  return issues;
}

function validateInteger(schema: Extract<SchemaNode, { kind: "integer" }>, value: unknown, path: string): readonly ParamIssue[] {
  const bounds = `${schema.min === undefined ? "" : ` >= ${schema.min}`}${schema.max === undefined ? "" : ` <= ${schema.max}`}`;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return [issue(path, "wrong-type", `must be an integer${bounds}, saw ${describeShape(value)}`)];
  }
  if (schema.min !== undefined && value < schema.min) return [issue(path, "out-of-range", `must be an integer${bounds}, saw ${value}`)];
  if (schema.max !== undefined && value > schema.max) return [issue(path, "out-of-range", `must be an integer${bounds}, saw ${value}`)];
  return [];
}

function validateArray(schema: Extract<SchemaNode, { kind: "array" }>, value: unknown, path: string): readonly ParamIssue[] {
  if (!Array.isArray(value)) return [issue(path, "wrong-type", `must be an array, saw ${describeShape(value)}`)];
  const issues: ParamIssue[] = [];
  if (schema.minItems !== undefined && value.length < schema.minItems) {
    issues.push(issue(path, "too-few-items", `must carry at least ${schema.minItems} items, saw ${value.length}`));
  }
  if (schema.maxItems !== undefined && value.length > schema.maxItems) {
    issues.push(issue(path, "too-many-items", `must carry at most ${schema.maxItems} items, saw ${value.length}`));
  }
  value.forEach((item, index) => {
    issues.push(...validateToSchema(schema.items, item, indexPath(path, index)));
  });
  return issues;
}

function validateObject(schema: Extract<SchemaNode, { kind: "object" }>, value: unknown, path: string): readonly ParamIssue[] {
  if (!isRecord(value)) return [issue(path, "wrong-type", `must be an object, saw ${describeShape(value)}`)];
  const issues: ParamIssue[] = [];
  const allowed = Object.keys(schema.properties).sort();
  for (const key of Object.keys(value).sort()) {
    if (Object.hasOwn(schema.properties, key)) continue;
    issues.push(
      issue(childPath(path, key), "unexpected-property", `is not a known property here; allowed: ${allowed.join(", ") || "(none)"}`),
    );
  }
  for (const key of schema.required) {
    if (Object.hasOwn(value, key)) continue;
    issues.push(issue(childPath(path, key), "missing-required", "is required"));
  }
  for (const key of Object.keys(schema.properties).sort()) {
    if (!Object.hasOwn(value, key)) continue;
    const node = schema.properties[key];
    if (node === undefined) continue;
    issues.push(...validateToSchema(node, value[key], childPath(path, key)));
  }
  return issues;
}

/**
 * A union accepts the value if *any* variant does.
 *
 * On refusal it reports the variant with the fewest problems (first one on a tie),
 * so the message names the closest shape instead of listing every branch. That is
 * what makes `{ key, keyPrefix }` come back as "keyPrefix is not a known property"
 * rather than as two unrelated complaints.
 */
function validateUnion(schema: Extract<SchemaNode, { kind: "union" }>, value: unknown, path: string): readonly ParamIssue[] {
  let best: readonly ParamIssue[] | undefined;
  for (const variant of schema.variants) {
    const issues = validateToSchema(variant, value, path);
    if (issues.length === 0) return [];
    if (best === undefined || issues.length < best.length) best = issues;
  }
  return best ?? [];
}

/** Every params refusal in one value; an empty array means "compiled". */
export function validateToSchema(schema: SchemaNode, value: unknown, path: string): readonly ParamIssue[] {
  switch (schema.kind) {
    case "string":
      return validateString(schema, value, path);
    case "integer":
      return validateInteger(schema, value, path);
    case "literal":
      return schema.allowed.some((allowed) => allowed === value)
        ? []
        : [issue(path, "not-allowed-value", `must be one of: ${schema.allowed.map((allowed) => JSON.stringify(allowed)).join(", ")}, saw ${describeShape(value)}`)];
    case "json":
      return isJsonValue(value) ? [] : [issue(path, "not-json", `must be a JSON value, saw ${describeShape(value)}`)];
    case "array":
      return validateArray(schema, value, path);
    case "object":
      return validateObject(schema, value, path);
    case "union":
      return validateUnion(schema, value, path);
  }
}
