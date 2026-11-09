/**
 * `sanitize`: the explicit, offline export of a shareable copy of one `report.json`
 * (lane C2, pi-workflow-simulator#25 item 2; design #7 section 5).
 *
 * Design #7 section 5 keeps `params.task` and the local run paths in the original
 * report as evidence, forbids guess-based redaction, and requires the shared copy
 * to be produced explicitly with a list of what it dropped. Three consequences:
 *
 * - nothing here runs as part of `run`: the source is read once, never rewritten,
 *   and no network or ticket write exists on this path;
 * - the export is not a report. It drops `reportSchemaVersion` and adds
 *   `sanitized: true`, so `validateReportV1` refuses it;
 * - the removal list is a census: the read-back re-derives the marker set from the
 *   written document and compares it with the written table in both directions,
 *   and refuses an absolute path that survived the policy. Mismatch is exit 4.
 *
 * The policy is small and enumerated: two local-path classes and the one free-text
 * channel the design names (`params.task`). It does not grep for secrets and does
 * not touch `preflight.args` or `calls[].result`; `removed-fields.md` says so,
 * because a sanitizer that guesses hands out a false sense of safety.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import type { ReportV1 } from "../contracts/report.ts";
import { validateReportV1 } from "../contracts/report.ts";
import { contractProblems, type ContractProblem, type ContractValidationResult } from "../contracts/validation-result.ts";
import type { SimulationExitCode } from "../report/index.ts";

/** The two files one `sanitize` run writes; nothing else is copied. */
export const SANITIZED_REPORT_FILE = "report.sanitized.json";
export const REMOVED_FIELDS_FILE = "removed-fields.md";

/** Version of the export document this module writes and validates. */
export const SANITIZED_REPORT_VERSION = 1;

/**
 * The closed policy set. Every removal names exactly one of these and
 * `removed-fields.md` expands each one, so a reader never has to infer what
 * "removed" meant.
 */
export const SANITIZE_POLICIES = ["local-path", "local-path-basename", "free-text-task"] as const;
export type SanitizePolicy = (typeof SANITIZE_POLICIES)[number];

/**
 * The one free-text channel design #7 section 5 names: `params.task` is arbitrary
 * text that can carry a whole brief or a credential. Adding a key is a policy
 * change, which is why this is a constant and not a heuristic.
 */
export const FREE_TEXT_PARAM_KEYS = ["task"] as const;

export interface SanitizeRemoval {
  /** Path in the original report, e.g. `calls[0].params.task`. */
  readonly path: string;
  readonly policy: SanitizePolicy;
  /** Length of the removed value: the one piece of evidence about it that is kept. */
  readonly characters: number;
}

/**
 * The export document: `ReportV1` minus `reportSchemaVersion`, plus a five-field
 * envelope. Field types are untouched: redaction replaces a string with a string,
 * so no shape invariant can be created or destroyed. Only the identity "this is a
 * report" and the absoluteness of local paths are lost, and neither may travel.
 */
export type SanitizedReportV1 = Omit<ReportV1, "reportSchemaVersion"> & {
  readonly sanitized: true;
  readonly sanitizedReportVersion: 1;
  readonly sourceReportSchemaVersion: 1;
  /** sha256 of the exact source bytes, so a reader can tie the copy to the evidence. */
  readonly sourceReportSha256: string;
  readonly removedFieldCount: number;
};

export interface SanitizeBuildInput {
  readonly report: ReportV1;
  readonly sourceReportSha256: string;
}

export interface SanitizeBuild {
  readonly document: SanitizedReportV1;
  readonly removals: readonly SanitizeRemoval[];
}

const MARKER_PATTERN = /^\[removed: ([a-z-]+)(?:,[^\]]*)?\]$/u;
const ROW_PATTERN = /^\| \d+ \| `([^`]+)` \| `([a-z-]+)` \|/u;

function marker(policy: SanitizePolicy, detail?: string): string {
  return detail === undefined ? `[removed: ${policy}]` : `[removed: ${policy}, ${detail}]`;
}

/** One path notation for the document walk and for the removal rows: they must agree. */
function childPath(parent: string, key: string | number): string {
  if (typeof key === "number") return `${parent}[${key}]`;
  return parent === "" ? key : `${parent}.${key}`;
}

function redactPath(path: string, field: string, policy: "local-path" | "local-path-basename", removals: SanitizeRemoval[]): string {
  removals.push({ path: field, policy, characters: path.length });
  return policy === "local-path-basename" ? marker(policy, `was ${basename(path)}`) : marker(policy);
}

/**
 * Removes a free-text value whatever its JSON type is: a task written as an array
 * or an object still carries text, and leaving it because "it is not a string" is
 * exactly the kind of quiet hole this module exists to avoid.
 */
function redactFreeText(value: unknown, field: string, removals: SanitizeRemoval[]): string {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  removals.push({ path: field, policy: "free-text-task", characters: text.length });
  return marker("free-text-task", `${text.length} chars`);
}

function redactParams(params: Readonly<Record<string, unknown>>, index: number, removals: SanitizeRemoval[]): Readonly<Record<string, unknown>> {
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    redacted[key] = (FREE_TEXT_PARAM_KEYS as readonly string[]).includes(key)
      ? redactFreeText(value, childPath(`calls[${index}].params`, key), removals)
      : value;
  }
  return redacted;
}

/** The export, built in document key order so the removal rows read like the file. */
export function buildSanitizedReport(input: SanitizeBuildInput): SanitizeBuild {
  const { report } = input;
  const removals: SanitizeRemoval[] = [];
  const body: Omit<SanitizedReportV1, "removedFieldCount"> = {
    sanitized: true,
    sanitizedReportVersion: SANITIZED_REPORT_VERSION,
    sourceReportSchemaVersion: report.reportSchemaVersion,
    sourceReportSha256: input.sourceReportSha256,
    scenario: {
      path: redactPath(report.scenario.path, "scenario.path", "local-path-basename", removals),
      contractVersion: report.scenario.contractVersion,
    },
    target: {
      path: redactPath(report.target.path, "target.path", "local-path-basename", removals),
      sha256: report.target.sha256,
    },
    runtime: report.runtime,
    preflight: {
      ...report.preflight,
      cwd: redactPath(report.preflight.cwd, "preflight.cwd", "local-path", removals),
      agents: report.preflight.agents.map((agent, index) => ({
        ...agent,
        path: agent.path === null ? null : redactPath(agent.path, `preflight.agents[${index}].path`, "local-path", removals),
      })),
      // The preflight keeps its own copy of both paths; the same fact gets the same policy.
      scenario: {
        path: redactPath(report.preflight.scenario.path, "preflight.scenario.path", "local-path-basename", removals),
        contractVersion: report.preflight.scenario.contractVersion,
      },
      target: {
        path: redactPath(report.preflight.target.path, "preflight.target.path", "local-path-basename", removals),
        sha256: report.preflight.target.sha256,
      },
    },
    calls: report.calls.map((call, index) => ({ ...call, params: redactParams(call.params, index, removals) })),
    controls: report.controls,
    checks: report.checks,
    execution: report.execution,
    verdict: report.verdict,
    expectation: report.expectation,
    artifacts: {
      reportPath: redactPath(report.artifacts.reportPath, "artifacts.reportPath", "local-path", removals),
      tracePath: redactPath(report.artifacts.tracePath, "artifacts.tracePath", "local-path", removals),
      summaryPath: redactPath(report.artifacts.summaryPath, "artifacts.summaryPath", "local-path", removals),
    },
  };
  return { document: { ...body, removedFieldCount: removals.length }, removals: [...removals] };
}

/**
 * Every string leaf that still looks like a local absolute path: the domain half of
 * the read-back. The marker census stays self-consistent if a redaction is deleted
 * together with its row, so "no local path leaves this machine" is checked on the
 * written bytes instead of being inferred from the rows.
 */
function absoluteLeaves(value: unknown, path = "", found: string[] = []): string[] {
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
function readRemovedFieldRows(markdown: string): readonly { readonly path: string; readonly policy: string }[] {
  const rows: { path: string; policy: string }[] = [];
  for (const line of markdown.split("\n")) {
    const match = ROW_PATTERN.exec(line);
    const [, path, policy] = match ?? [];
    if (path !== undefined && policy !== undefined) rows.push({ path, policy });
  }
  return rows;
}


export const SANITIZE_USAGE_TEXT = [
  "usage: pi-workflow-simulator sanitize <absolute-report.json> --out <absolute-dir>",
  "",
  "  sanitize <report.json>  write a shareable copy plus removed-fields.md; never runs a scenario",
  "  --out <dir>             absolute output directory; existing files are refused, never overwritten",
  "",
  "exit codes: 0 export written and read back, 2 refused before writing, 4 write or read-back failure",
].join("\n");

export interface SanitizeCommand {
  readonly kind: "sanitize";
  readonly reportPath: string;
  readonly outDir: string;
}

export type ParsedSanitize = SanitizeCommand | { readonly kind: "help" } | { readonly kind: "usage-error"; readonly message: string };

/** Pure: no filesystem, no environment, no default output directory. */
export function parseSanitizeArgs(argv: readonly string[]): ParsedSanitize {
  let reportPath: string | null = null;
  let outDir: string | null = null;
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (token === "--help" || token === "-h") return { kind: "help" };
    if (token === "--out" || token.startsWith("--out=")) {
      if (outDir !== null) return { kind: "usage-error", message: "--out was given twice" };
      const inline = token.startsWith("--out=") ? token.slice("--out=".length) : null;
      if (inline === "") return { kind: "usage-error", message: "--out needs a value" };
      const value = inline ?? argv[index + 1];
      if (value === undefined || value.startsWith("--")) return { kind: "usage-error", message: "--out needs a value" };
      outDir = value;
      index += inline === null ? 2 : 1;
      continue;
    }
    if (token.startsWith("-")) return { kind: "usage-error", message: `unknown option "${token}"` };
    if (reportPath !== null) {
      return { kind: "usage-error", message: `sanitize takes exactly one report, got "${token}" as well as "${reportPath}"` };
    }
    reportPath = token;
    index += 1;
  }
  if (reportPath === null) return { kind: "usage-error", message: "missing report path; expected `sanitize <absolute-report.json> --out <absolute-dir>`" };
  if (outDir === null) return { kind: "usage-error", message: "missing --out; the export needs an explicit output directory" };
  // Same rule as `run`: a relative path would make the export depend on the shell cwd.
  if (!isAbsolute(reportPath)) return { kind: "usage-error", message: `sanitize needs an absolute report path, got "${reportPath}"` };
  if (!isAbsolute(outDir)) return { kind: "usage-error", message: `sanitize needs an absolute output directory, got "${outDir}"` };
  return { kind: "sanitize", reportPath, outDir };
}

export interface SanitizeIo {
  readonly write: (text: string) => void;
  readonly writeError: (text: string) => void;
}

export interface SanitizeResult {
  readonly exitCode: SimulationExitCode;
  readonly dir: string | null;
  readonly removedFieldCount: number;
  readonly message: string;
}

/** Exit 2 (refused before writing) versus exit 4 (the write or its read-back failed). */
class SanitizeRefusal extends Error {}

const STDIO: SanitizeIo = {
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    process.stderr.write(text);
  },
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Write through a sibling temporary name: no partial file under the final name. */
function writeThroughTemp(path: string, content: string): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  renameSync(temporary, path);
}

/**
 * The read-back half: a file is a claim until it has been parsed again. Three
 * invariants about the *pair* of files - the document is a sanitized export and not
 * a report, no local path survived, and its markers are exactly the rows on disk
 * (both directions). Any mismatch is a write failure, never a warning.
 */
function verifyWrittenExport(input: {
  readonly reportPath: string;
  readonly fieldsPath: string;
  readonly document: SanitizedReportV1;
  readonly removals: readonly SanitizeRemoval[];
}): void {
  const written: unknown = JSON.parse(readFileSync(input.reportPath, "utf8"));
  if (validateReportV1(written).valid) {
    throw new Error("the export validates as a report; a shared copy must not be evidence");
  }
  const problems = validateSanitizedReportV1(written, input.removals).problems;
  if (problems.length > 0) {
    throw new Error(`the written export does not implement its removal list: ${problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ")}`);
  }
  const survived = absoluteLeaves(written);
  if (survived.length > 0) {
    throw new Error(`the export still carries a local absolute path at ${survived.join(", ")}: the policy did not fire there`);
  }
  const rows = readRemovedFieldRows(readFileSync(input.fieldsPath, "utf8"));
  const expected = input.removals.map((removal) => `${removal.path} ${removal.policy}`);
  const actual = rows.map((row) => `${row.path} ${row.policy}`);
  if (actual.join("|") !== expected.join("|")) {
    throw new Error(`${REMOVED_FIELDS_FILE} lists ${actual.length} rows, the export removed ${expected.length}: ${actual.join(", ")}`);
  }
  for (const path of [input.reportPath, input.fieldsPath]) {
    if (statSync(path).size === 0) throw new Error(`${path} is empty after the read-back`);
  }
}

export async function runSanitizeCli(input: { readonly argv: readonly string[]; readonly io?: SanitizeIo }): Promise<SanitizeResult> {
  const io = input.io ?? STDIO;
  const parsed = parseSanitizeArgs(input.argv);
  if (parsed.kind === "help") {
    io.write(`${SANITIZE_USAGE_TEXT}\n`);
    return { exitCode: 0, dir: null, removedFieldCount: 0, message: "help" };
  }
  if (parsed.kind === "usage-error") {
    io.writeError(`${parsed.message}\n\n${SANITIZE_USAGE_TEXT}\n`);
    return { exitCode: 2, dir: null, removedFieldCount: 0, message: parsed.message };
  }

  let source: string;
  try {
    source = readFileSync(parsed.reportPath, "utf8");
  } catch (error) {
    const message = `the report could not be read: ${messageOf(error)}`;
    io.writeError(`${message}\n`);
    return { exitCode: 2, dir: null, removedFieldCount: 0, message };
  }
  let loaded: unknown;
  try {
    loaded = JSON.parse(source);
  } catch (error) {
    const message = `the report is not JSON: ${messageOf(error)}`;
    io.writeError(`${message}\n`);
    return { exitCode: 2, dir: null, removedFieldCount: 0, message };
  }
  const validation = validateReportV1(loaded);
  if (!validation.valid) {
    const detail = validation.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
    const message = `${parsed.reportPath} is not a ReportV1 report.json: ${detail}`;
    io.writeError(`${message}\n`);
    return { exitCode: 2, dir: null, removedFieldCount: 0, message };
  }

  const { document, removals } = buildSanitizedReport({ report: loaded as ReportV1, sourceReportSha256: sha256(source) });
  const reportPath = join(parsed.outDir, SANITIZED_REPORT_FILE);
  const fieldsPath = join(parsed.outDir, REMOVED_FIELDS_FILE);
  try {
    for (const path of [reportPath, fieldsPath]) {
      if (existsSync(path)) throw new SanitizeRefusal(`refusing to overwrite ${path}`);
    }
    mkdirSync(parsed.outDir, { recursive: true });
    writeThroughTemp(fieldsPath, renderRemovedFields({ document, removals }));
    writeThroughTemp(reportPath, `${JSON.stringify(document, null, 2)}\n`);
    verifyWrittenExport({ reportPath, fieldsPath, document, removals });
  } catch (error) {
    const message = messageOf(error);
    io.writeError(`${message}\n`);
    const refused = error instanceof SanitizeRefusal;
    return { exitCode: refused ? 2 : 4, dir: null, removedFieldCount: refused ? 0 : removals.length, message };
  }

  io.write(`sanitized: ${reportPath}\nremoved fields: ${fieldsPath} (${removals.length} fields removed)\n`);
  return { exitCode: 0, dir: parsed.outDir, removedFieldCount: removals.length, message: `${removals.length} fields removed` };
}

/** Bin entry for the subcommand; the exit code is the only signal a shell needs. */
export async function sanitizeMain(argv: readonly string[]): Promise<number> {
  const result = await runSanitizeCli({ argv });
  return result.exitCode;
}

