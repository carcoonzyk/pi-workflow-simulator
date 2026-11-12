/**
 * Reusable schema fragments for the published params contracts (#39 Q7).
 *
 * Kept apart from `schema.ts` so the validator stays generic and the *closed*
 * predicate set owns the shapes it shares; `launch.param`, `launch.task.json`
 * and `result.field` literally embed {@link fieldAssertionObject}, which is what
 * "unified FieldAssertion" means at the schema level.
 */
import type { SchemaNode } from "./schema.ts";
import { FIELD_OPS } from "./types.ts";

/** `{ key, occurrence? }` — occurrence is 1-based, never 0. */
export const SELECTOR_SCHEMA: SchemaNode = {
  kind: "object",
  properties: {
    key: { kind: "string", nonEmpty: true, maxLength: 512 },
    occurrence: { kind: "integer", min: 1 },
  },
  required: ["key"],
};

const TEXT_ARRAY: SchemaNode = {
  kind: "array",
  items: { kind: "string", maxLength: 512 },
  maxItems: 32,
};

const WRITE_ARRAY: SchemaNode = {
  kind: "array",
  items: { kind: "string", nonEmpty: true, maxLength: 1024 },
  maxItems: 64,
};

const JSON_VALUE: SchemaNode = { kind: "json" };

/**
 * One object schema for every field-shaped predicate, plus whatever properties the
 * predicate adds.
 *
 * The `expected` coupling (required for `equals`/`notEquals`/`length`, refused for
 * `exists`/`absent`) is enforced by {@link assertionIssues} rather than by a union
 * of two schemas: a union would answer "op must be one of exists/absent" for a
 * typo like `op: "matches"`, which names neither the real op set nor the coupling.
 */
export function fieldAssertionObject(base: Readonly<Record<string, SchemaNode>>, required: readonly string[]): SchemaNode {
  return {
    kind: "object",
    properties: {
      ...base,
      path: { kind: "string", maxLength: 2048 },
      op: { kind: "literal", allowed: [...FIELD_OPS] },
      expected: JSON_VALUE,
    },
    required: [...required, "path", "op"],
  };
}

/** `{ participants: Participant[] }`, shared by the two participant predicates. */
export const PARTICIPANTS_SCHEMA: SchemaNode = {
  kind: "object",
  properties: {
    participants: {
      kind: "array",
      maxItems: 64,
      items: {
        kind: "object",
        properties: {
          key: { kind: "string", nonEmpty: true, maxLength: 512 },
          role: { kind: "literal", allowed: ["writer", "merger", "reader"] },
          agent: { kind: "string", nonEmpty: true, maxLength: 512 },
          writes: WRITE_ARRAY,
        },
        required: ["key", "role", "agent", "writes"],
      },
    },
  },
  required: ["participants"],
};

export const TEXT_ARRAY_SCHEMA: SchemaNode = TEXT_ARRAY;
export const JSON_VALUE_SCHEMA: SchemaNode = JSON_VALUE;
