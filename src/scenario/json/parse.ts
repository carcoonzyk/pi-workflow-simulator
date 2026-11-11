import { getNodePath, getNodeValue, parseTree, printParseErrorCode, type JsoncNode, type JsoncParseError } from "./deps.ts";
import { pointerJoin, validationIssue, type ValidationIssue } from "./issues.ts";
import { lineColumnAt } from "./location.ts";

/**
 * Strict JSON parsing (contract #38 section 3, research #41).
 *
 * `JSON.parse` is not a strict reader: duplicate keys silently last-win,
 * `${n}`-shaped integers lose precision and reviver gives no offsets. The strict
 * shape is therefore: jsonc-parser with comments and trailing commas disabled,
 * any parse error is fatal, then an AST walk for the two rules the library does
 * not offer - duplicate keys per object and integer literals outside
 * `Number.isSafeInteger`. Offsets stay UTF-16 code units (the string index an
 * editor shows), never byte offsets.
 */
export type ScenarioDocumentParseResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

const STRICT_PARSE_OPTIONS = { disallowComments: true, allowTrailingComma: false } as const;

function syntaxIssues(text: string, errors: readonly JsoncParseError[]): readonly ValidationIssue[] {
  const seen = new Set<number>();
  const issues: ValidationIssue[] = [];
  for (const error of errors) {
    // jsonc reports several error codes for one broken spot (a trailing comma
    // yields both CloseBraceExpected and CommaExpected); one issue per offset
    // keeps the refusal list one-per-location instead of shouting twice.
    if (seen.has(error.offset)) continue;
    seen.add(error.offset);
    const { line, column } = lineColumnAt(text, error.offset);
    issues.push(
      validationIssue("malformed-json", `must be strict JSON (${printParseErrorCode(error.error)})`, "", {
        offset: error.offset,
        line,
        column,
      }),
    );
  }
  if (issues.length === 0) {
    issues.push(validationIssue("malformed-json", "must be a JSON document", ""));
  }
  return issues;
}

function pointerOf(node: JsoncNode): string {
  return getNodePath(node).reduce<string>((pointer, segment) => pointerJoin(pointer, segment), "");
}

function locationOf(text: string, node: JsoncNode): { offset: number; line: number; column: number } {
  return { offset: node.offset, ...lineColumnAt(text, node.offset) };
}

function numberIssues(text: string, node: JsoncNode): readonly ValidationIssue[] {
  const value = node.value;
  if (typeof value !== "number") return [];
  const pointer = pointerOf(node);
  if (!Number.isFinite(value)) {
    return [validationIssue("non-finite-number", `number literal ${text.slice(node.offset, node.offset + node.length)} is outside the finite range`, pointer, locationOf(text, node))];
  }
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    const literal = text.slice(node.offset, node.offset + node.length);
    return [validationIssue("unsafe-integer", `integer literal ${literal} is outside Number.isSafeInteger range; store the identifier as a string`, pointer, locationOf(text, node))];
  }
  return [];
}

function collect(text: string, node: JsoncNode, issues: ValidationIssue[]): void {
  if (node.type === "number") {
    issues.push(...numberIssues(text, node));
    return;
  }
  if (node.type === "object") {
    const seen = new Set<string>();
    for (const property of node.children ?? []) {
      const keyNode = property.children?.[0];
      const valueNode = property.children?.[1];
      if (keyNode === undefined) continue;
      const key = String(keyNode.value);
      if (seen.has(key)) {
        issues.push(validationIssue("duplicate-key", `key ${JSON.stringify(key)} appears more than once in this object`, pointerOf(keyNode), locationOf(text, keyNode)));
      } else {
        seen.add(key);
      }
      if (valueNode !== undefined) collect(text, valueNode, issues);
    }
    return;
  }
  if (node.type === "array") {
    for (const child of node.children ?? []) collect(text, child, issues);
  }
}

/** Parses one already-decoded scenario text; the first broken rule wins per stage. */
export function parseScenarioDocument(text: string): ScenarioDocumentParseResult {
  const errors: JsoncParseError[] = [];
  const root = parseTree(text, errors, STRICT_PARSE_OPTIONS);
  if (root === undefined || errors.length > 0) {
    return { ok: false, issues: syntaxIssues(text, errors) };
  }
  const issues: ValidationIssue[] = [];
  collect(text, root, issues);
  if (issues.length > 0) return { ok: false, issues };
  // jsonc's node.value is only the constructed value on leaf nodes; the root
  // object needs getNodeValue to become the document.
  return { ok: true, value: getNodeValue(root) as unknown };
}
