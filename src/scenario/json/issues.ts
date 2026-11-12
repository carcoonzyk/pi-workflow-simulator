/**
 * Structured validation issues (lane A1, pi-workflow-simulator#51; delivery
 * contract #45 section 2).
 *
 * `ValidationOutcome.issues` is a stable array of `{code, kind, message, pointer}`
 * plus optional source location. The CLI's human rendering and the Codemode
 * structuredContent are both derived from these values, so a refusal is one
 * vocabulary rather than a stack trace. A JSON pointer (`""` = document root) is
 * the addressing unit; offsets are UTF-16 code units into the decoded text.
 */
export const VALIDATION_ISSUE_KINDS = ["io", "encoding", "syntax", "schema", "semantic"] as const;
export type ValidationIssueKind = (typeof VALIDATION_ISSUE_KINDS)[number];

/** Closed vocabulary of A1 refusal codes; each one names a distinct broken rule. */
export const JSON_SCENARIO_ISSUE_CODES = [
  "invalid-path",
  "unreadable-source",
  // Not a document defect: the *input format* is retired (pi-workflow-simulator#68).
  // It lives in this vocabulary so a caller matches one code, not a sentence.
  "unsupported-format",
  "byte-order-mark",
  "invalid-utf8",
  "malformed-json",
  "duplicate-key",
  "unsafe-integer",
  "non-finite-number",
  "unknown-field",
  "missing-required",
  "invalid-type",
  "invalid-value",
  "schema-violation",
  "unknown-profile",
  "duplicate-check-name",
  "duplicate-failed-check",
  "unknown-failed-check",
  "expect-unexpected-failed-checks",
  "expect-missing-failed-checks",
  "duplicate-selector",
  "cwd-not-absolute",
  "cwd-unresolvable",
] as const;
export type JsonScenarioIssueCode = (typeof JSON_SCENARIO_ISSUE_CODES)[number];

const ISSUE_KIND_BY_CODE: Readonly<Record<JsonScenarioIssueCode, ValidationIssueKind>> = {
  "invalid-path": "io",
  "unreadable-source": "io",
  "unsupported-format": "io",
  "byte-order-mark": "encoding",
  "invalid-utf8": "encoding",
  "malformed-json": "syntax",
  "duplicate-key": "syntax",
  "unsafe-integer": "syntax",
  "non-finite-number": "syntax",
  "unknown-field": "schema",
  "missing-required": "schema",
  "invalid-type": "schema",
  "invalid-value": "schema",
  "schema-violation": "schema",
  "unknown-profile": "semantic",
  "duplicate-check-name": "semantic",
  "duplicate-failed-check": "semantic",
  "unknown-failed-check": "semantic",
  "expect-unexpected-failed-checks": "semantic",
  "expect-missing-failed-checks": "semantic",
  "duplicate-selector": "semantic",
  "cwd-not-absolute": "semantic",
  "cwd-unresolvable": "semantic",
};

/** Where the problem sits in the source text; absent for whole-document refusals. */
export interface IssueLocation {
  /** UTF-16 code unit offset into the decoded text, as jsonc-parser reports it. */
  readonly offset?: number;
  /** 1-based line. */
  readonly line?: number;
  /** 1-based column. */
  readonly column?: number;
  /** JSON Schema evaluation path, for schema issues. */
  readonly schemaPath?: string;
}

export interface ValidationIssue {
  readonly code: JsonScenarioIssueCode;
  readonly kind: ValidationIssueKind;
  readonly message: string;
  /** JSON pointer; `""` addresses the document root. */
  readonly pointer: string;
  readonly offset?: number;
  readonly line?: number;
  readonly column?: number;
  readonly schemaPath?: string;
}

/** Builds one issue; the coarse kind is derived from the code, never passed in. */
export function validationIssue(
  code: JsonScenarioIssueCode,
  message: string,
  pointer: string,
  location: IssueLocation = {},
): ValidationIssue {
  return {
    code,
    kind: ISSUE_KIND_BY_CODE[code],
    message,
    pointer,
    ...(location.offset === undefined ? {} : { offset: location.offset }),
    ...(location.line === undefined ? {} : { line: location.line }),
    ...(location.column === undefined ? {} : { column: location.column }),
    ...(location.schemaPath === undefined ? {} : { schemaPath: location.schemaPath }),
  };
}

/** Escapes one JSON pointer segment (RFC 6901). */
export function pointerSegment(key: string | number): string {
  return String(key).replaceAll("~", "~0").replaceAll("/", "~1");
}

/** Appends one segment to a pointer. */
export function pointerJoin(pointer: string, key: string | number): string {
  return `${pointer}/${pointerSegment(key)}`;
}
