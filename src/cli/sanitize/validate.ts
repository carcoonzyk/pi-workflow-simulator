/**
 * The read-back half of `sanitize`: does the written document implement the removal
 * list it claims, and does the table on disk list exactly those rows
 * (pi-workflow-simulator#27 split this out of `src/cli/sanitize.ts`).
 *
 * Both questions are answered from the *written* bytes instead of the builder's own
 * bookkeeping. The marker census stays self-consistent if a redaction is deleted
 * together with its row, so `absoluteLeaves` checks the domain half on the document
 * itself: "no local path leaves this machine" is measured, not inferred.
 */
import { contractProblems, type ContractProblem, type ContractValidationResult } from "../../contracts/validation-result.ts";
import {
  MARKER_PATTERN,
  SANITIZED_REPORT_FILE,
  SANITIZED_REPORT_VERSION,
  childPath,
  type SanitizeRemoval,
  type SanitizedReportV1,
} from "./policy.ts";

const ROW_PATTERN = /^\| \d+ \| `([^`]+)` \| `([a-z-]+)` \|/u;


/**
 * Every string leaf that still looks like a local absolute path: the domain half of
 * the read-back. The marker census stays self-consistent if a redaction is deleted
 * together with its row, so "no local path leaves this machine" is checked on the
 * written bytes instead of being inferred from the rows.
 */
export function absoluteLeaves(value: unknown, path = "", found: string[] = []): string[] {
  if (typeof value === "string") {
    if (value.startsWith("/")) found.push(path);
    return found;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => absoluteLeaves(item, childPath(path, index), found));
    return found;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) absoluteLeaves(item, childPath(path, key), found);
  }
  return found;
}

/** Every redaction marker in a document, by the same path notation the rows use. */
function collectMarkers(value: unknown, path = "", found = new Map<string, string>()): Map<string, string> {
  if (typeof value === "string") {
    const policy = MARKER_PATTERN.exec(value)?.[1];
    if (policy !== undefined) found.set(path, policy);
    return found;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectMarkers(item, childPath(path, index), found));
    return found;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) collectMarkers(item, childPath(path, key), found);
  }
  return found;
}

/**
 * Validates the export against the removal rows it claims to implement.
 *
 * Two refusals matter here and both are about identity rather than shape: a
 * document carrying `reportSchemaVersion` is not a sanitized export, and a marker
 * set that differs from the recorded rows means the table the reader sees is not
 * the table the file implements.
 */
export function validateSanitizedReportV1(value: unknown, expected: readonly SanitizeRemoval[]): ContractValidationResult {
  const problems: ContractProblem[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return contractProblems([{ path: "", message: "the sanitized export must be an object" }]);
  }
  const document: Readonly<Record<string, unknown>> = value as Readonly<Record<string, unknown>>;
  if (document["sanitized"] !== true) problems.push({ path: "sanitized", message: "must be the literal true" });
  if (document["sanitizedReportVersion"] !== SANITIZED_REPORT_VERSION) {
    problems.push({ path: "sanitizedReportVersion", message: `must be ${SANITIZED_REPORT_VERSION}` });
  }
  if (document["sourceReportSchemaVersion"] !== 1) {
    problems.push({ path: "sourceReportSchemaVersion", message: "must record the source report schema version 1" });
  }
  const digest = document["sourceReportSha256"];
  if (typeof digest !== "string" || !/^[0-9a-f]{64}$/u.test(digest)) {
    problems.push({ path: "sourceReportSha256", message: "must be a lowercase sha256 hex digest" });
  }
  if (document["reportSchemaVersion"] !== undefined) {
    problems.push({ path: "reportSchemaVersion", message: "a sanitized export must not carry the report schema version: it is not a report" });
  }
  if (document["removedFieldCount"] !== expected.length) {
    problems.push({ path: "removedFieldCount", message: `must equal the ${expected.length} recorded removals` });
  }
  const markers = collectMarkers(document);
  for (const removal of expected) {
    const policy = markers.get(removal.path);
    if (policy === undefined) {
      problems.push({ path: removal.path, message: `the removal list records this field (${removal.policy}), but the document carries no marker here` });
    } else if (policy !== removal.policy) {
      problems.push({ path: removal.path, message: `the marker policy ${policy} is not the recorded ${removal.policy}` });
    }
  }
  const recorded = new Set(expected.map((removal) => removal.path));
  for (const [path, policy] of markers) {
    if (!recorded.has(path)) problems.push({ path, message: `the document carries a ${policy} marker the removal list does not record` });
  }
  return contractProblems(problems);
}

/** The human half of the export: what was removed, under which policy, and what stayed. */
export function renderRemovedFields(input: { readonly document: SanitizedReportV1; readonly removals: readonly SanitizeRemoval[] }): string {
  const { document, removals } = input;
  const rows = removals.map(
    (removal, index) => `| ${index + 1} | \`${removal.path}\` | \`${removal.policy}\` | ${removal.characters} characters removed |`,
  );
  return `${[
    "# Removed fields",
    "",
    "This directory is a **shared copy, not evidence**: \`report.sanitized.json\` has no",
    "\`reportSchemaVersion\` on purpose, so \`validateReportV1\` refuses it.",
    "",
    `- source: \`report.json\` (report schema ${document.sourceReportSchemaVersion}), sha256 \`${document.sourceReportSha256}\``,
    `- export: \`${SANITIZED_REPORT_FILE}\` (sanitized report version ${document.sanitizedReportVersion})`,
    `- fields removed: **${removals.length}**`,
    "",
    "| # | field | policy | detail |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    "## Policies",
    "",
    "- \`local-path\`: the absolute local path is replaced by the marker; nothing of it is kept.",
    "- \`local-path-basename\`: the same, but the file name is kept so a reader still knows what ran.",
    "- \`free-text-task\`: \`params.task\` is replaced by the marker; only its length is kept, because the text can carry a whole brief or a credential.",
    "",
    "## Kept on purpose",
    "",
    "\`preflight.args\`, \`calls[].result\`, \`checks[].message\`, \`target.sha256\`, the verdict and the",
    "expectation block are untouched: they are evidence, and design #7 section 5 forbids",
    "guess-based redaction. If \`preflight.args\` itself carries a credential, this export is not",
    "safe to share either.",
    "",
    "## Still unsanitized: trace.jsonl",
    "",
    "\`trace.jsonl\` is not part of this export. Its \`call.opened\` events carry \`params\`, so the raw",
    "trace can contain \`params.task\`; attach it only after its own review.",
  ].join("\n")}\n`;
}

/** Reads the rows back out of the written table; a format change is a read-back failure. */
export function readRemovedFieldRows(markdown: string): readonly { readonly path: string; readonly policy: string }[] {
  const rows: { path: string; policy: string }[] = [];
  for (const line of markdown.split("\n")) {
    const match = ROW_PATTERN.exec(line);
    const [, path, policy] = match ?? [];
    if (path !== undefined && policy !== undefined) rows.push({ path, policy });
  }
  return rows;
}
