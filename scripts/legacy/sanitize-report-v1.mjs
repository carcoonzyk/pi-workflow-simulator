#!/usr/bin/env node
/**
 * Frozen ReportV1 evidence sanitizer (pi-workflow-simulator#68, ticket C5).
 *
 * This is the **retired** ReportV1 export policy, kept as an offline, read-only
 * tool after the product stopped producing ReportV1 at all (hard cutover, #44
 * Resolution section 1). It exists so old evidence directories can still be turned
 * into shareable copies without the production package carrying the legacy policy:
 *
 *   node scripts/legacy/sanitize-report-v1.mjs <absolute-report.json> --out <absolute-dir>
 *
 * Three properties are load-bearing and each one is guarded by
 * `test/cli/legacy-sanitize-script.test.ts`:
 *
 * - **no repository imports.** Every constant, marker grammar and template below is
 *   a literal copy of the code that used to live in `src/cli/sanitize/{policy,validate,run}.ts`.
 *   A `src/**`/`dist/**` import would tie the frozen policy to code that is free to
 *   change, so the guard refuses any non-`node:` specifier;
 * - **byte-identical output.** The frozen fixture in `test/fixtures/legacy-sanitize/`
 *   was produced by the old in-process implementation before it was deleted, and this
 *   script must reproduce both files byte for byte;
 * - **not shipped.** `package.json` `files` has no `scripts` entry, so
 *   `npm pack` cannot contain this file (negative list pinned by the pack tests).
 *
 * Exit codes are the ones the subcommand always had: 0 written and read back, 2
 * refused before writing, 4 a write or read-back failure.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";

const SANITIZED_REPORT_FILE = "report.sanitized.json";
const REMOVED_FIELDS_FILE = "removed-fields.md";
const SANITIZED_REPORT_VERSION = 1;
const FREE_TEXT_PARAM_KEYS = ["task"];
const MARKER_PATTERN = /^\[removed: ([a-z-]+)(?:,[^\]]*)?\]$/u;
const ROW_PATTERN = /^\| \d+ \| `([^`]+)` \| `([a-z-]+)` \|/u;
const USAGE_TEXT = [
  "usage: node scripts/legacy/sanitize-report-v1.mjs <absolute-report.json> --out <absolute-dir>",
  "",
  "  Retired ReportV1 export: writes a shareable copy plus removed-fields.md.",
  "  ReportV2 exports are produced by the product CLI (`pi-workflow-simulator sanitize`).",
  "",
  "exit codes: 0 export written and read back, 2 refused before writing, 4 write or read-back failure",
].join("\n");

class Refusal extends Error {}

function marker(policy, detail) {
  return detail === undefined ? `[removed: ${policy}]` : `[removed: ${policy}, ${detail}]`;
}

/** One path notation for the document walk and for the removal rows: they must agree. */
function childPath(parent, key) {
  if (typeof key === "number") return `${parent}[${key}]`;
  return parent === "" ? key : `${parent}.${key}`;
}

function redactPath(path, field, policy, removals) {
  removals.push({ path: field, policy, characters: path.length });
  return policy === "local-path-basename" ? marker(policy, `was ${basename(path)}`) : marker(policy);
}

function redactFreeText(value, field, removals) {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  removals.push({ path: field, policy: "free-text-task", characters: text.length });
  return marker("free-text-task", `${text.length} chars`);
}

function redactParams(params, index, removals) {
  const redacted = {};
  for (const [key, value] of Object.entries(params)) {
    redacted[key] = FREE_TEXT_PARAM_KEYS.includes(key) ? redactFreeText(value, childPath(`calls[${index}].params`, key), removals) : value;
  }
  return redacted;
}

function need(condition, what) {
  if (!condition) throw new Refusal(`not a ReportV1 report.json: ${what}`);
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The precondition the old code answered with `validateReportV1`: the document must
 * carry the fields this policy walks. It is a shape check, not a second contract -
 * the contract itself lived in `src/contracts/report.ts` and retired with the
 * producer, so a copy of it here could drift from nothing.
 */
function assertReportV1(report) {
  need(isRecord(report), "the document must be a JSON object");
  need(report.reportSchemaVersion === 1, `reportSchemaVersion must be 1, got ${JSON.stringify(report.reportSchemaVersion)}`);
  need(isRecord(report.scenario) && typeof report.scenario.path === "string", "scenario.path must be a string");
  need(isRecord(report.target) && typeof report.target.path === "string", "target.path must be a string");
  need(isRecord(report.runtime), "runtime must be an object");
  const preflight = report.preflight;
  need(isRecord(preflight), "preflight must be an object");
  need(typeof preflight.cwd === "string", "preflight.cwd must be a string");
  need(Array.isArray(preflight.agents), "preflight.agents must be an array");
  for (const [index, agent] of preflight.agents.entries()) {
    need(isRecord(agent) && (agent.path === null || typeof agent.path === "string"), `preflight.agents[${index}].path must be a string or null`);
  }
  need(isRecord(preflight.scenario) && typeof preflight.scenario.path === "string", "preflight.scenario.path must be a string");
  need(isRecord(preflight.target) && typeof preflight.target.path === "string", "preflight.target.path must be a string");
  need(Array.isArray(report.calls), "calls must be an array");
  for (const [index, call] of report.calls.entries()) {
    need(isRecord(call) && isRecord(call.params), `calls[${index}].params must be an object`);
  }
  need(Array.isArray(report.controls), "controls must be an array");
  need(Array.isArray(report.checks), "checks must be an array");
  need(isRecord(report.execution), "execution must be an object");
  need(typeof report.verdict === "string", "verdict must be a string");
  need(isRecord(report.expectation), "expectation must be an object");
  const artifacts = report.artifacts;
  need(isRecord(artifacts), "artifacts must be an object");
  for (const key of ["reportPath", "tracePath", "summaryPath"]) {
    need(typeof artifacts[key] === "string", `artifacts.${key} must be a string`);
  }
}

/** The export, built in document key order so the removal rows read like the file. */
function buildSanitizedReport(report, sourceReportSha256) {
  const removals = [];
  const body = {
    sanitized: true,
    sanitizedReportVersion: SANITIZED_REPORT_VERSION,
    sourceReportSchemaVersion: report.reportSchemaVersion,
    sourceReportSha256,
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
  return { document: { ...body, removedFieldCount: removals.length }, removals };
}

/** The human half of the export: what was removed, under which policy, and what stayed. */
function renderRemovedFields(document, removals) {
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

/** Every string leaf that still looks like a local absolute path: the domain half of the read-back. */
function absoluteLeaves(value, path = "", found = []) {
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

function collectMarkers(value, path = "", found = new Map()) {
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

/** The read-back half: the same census the old `validateSanitizedReportV1` performed. */
function documentProblems(document, expected) {
  const problems = [];
  if (document.sanitized !== true) problems.push("sanitized: must be the literal true");
  if (document.sanitizedReportVersion !== SANITIZED_REPORT_VERSION) problems.push(`sanitizedReportVersion: must be ${SANITIZED_REPORT_VERSION}`);
  if (document.sourceReportSchemaVersion !== 1) problems.push("sourceReportSchemaVersion: must be 1");
  if (typeof document.sourceReportSha256 !== "string" || !/^[0-9a-f]{64}$/u.test(document.sourceReportSha256)) {
    problems.push("sourceReportSha256: must be a lowercase sha256 hex digest");
  }
  if (document.reportSchemaVersion !== undefined) problems.push("reportSchemaVersion: a sanitized export must not carry it");
  if (document.removedFieldCount !== expected.length) problems.push(`removedFieldCount: must equal the ${expected.length} recorded removals`);
  const markers = collectMarkers(document);
  for (const removal of expected) {
    const policy = markers.get(removal.path);
    if (policy === undefined) problems.push(`${removal.path}: the removal list records this field (${removal.policy}), but the document carries no marker here`);
    else if (policy !== removal.policy) problems.push(`${removal.path}: the marker policy ${policy} is not the recorded ${removal.policy}`);
  }
  const recorded = new Set(expected.map((removal) => removal.path));
  for (const [path, policy] of markers) {
    if (!recorded.has(path)) problems.push(`${path}: the document carries a ${policy} marker the removal list does not record`);
  }
  return problems;
}

function readRemovedFieldRows(markdown) {
  const rows = [];
  for (const line of markdown.split("\n")) {
    const match = ROW_PATTERN.exec(line);
    const [, path, policy] = match ?? [];
    if (path !== undefined && policy !== undefined) rows.push({ path, policy });
  }
  return rows;
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Write through a sibling temporary name: no partial file under the final name. */
function writeThroughTemp(path, content) {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  renameSync(temporary, path);
}

function verifyWrittenExport(input) {
  const written = JSON.parse(readFileSync(input.reportPath, "utf8"));
  const problems = documentProblems(written, input.removals);
  if (problems.length > 0) throw new Error(`the written export does not implement its removal list: ${problems.join("; ")}`);
  const survived = absoluteLeaves(written);
  if (survived.length > 0) throw new Error(`the export still carries a local absolute path at ${survived.join(", ")}: the policy did not fire there`);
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

function parseArgs(argv) {
  let reportPath = null;
  let outDir = null;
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
    if (reportPath !== null) return { kind: "usage-error", message: `sanitize takes exactly one report, got "${token}" as well as "${reportPath}"` };
    reportPath = token;
    index += 1;
  }
  if (reportPath === null) return { kind: "usage-error", message: "missing report path; expected `sanitize <absolute-report.json> --out <absolute-dir>`" };
  if (outDir === null) return { kind: "usage-error", message: "missing --out; the export needs an explicit output directory" };
  if (!isAbsolute(reportPath)) return { kind: "usage-error", message: `sanitize needs an absolute report path, got "${reportPath}"` };
  if (!isAbsolute(outDir)) return { kind: "usage-error", message: `sanitize needs an absolute output directory, got "${outDir}"` };
  return { kind: "sanitize", reportPath, outDir };
}

async function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.kind === "help") {
    process.stdout.write(`${USAGE_TEXT}\n`);
    return 0;
  }
  if (parsed.kind === "usage-error") {
    process.stderr.write(`${parsed.message}\n\n${USAGE_TEXT}\n`);
    return 2;
  }
  let source;
  try {
    source = readFileSync(parsed.reportPath, "utf8");
  } catch (error) {
    process.stderr.write(`the report could not be read: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  let loaded;
  try {
    loaded = JSON.parse(source);
  } catch (error) {
    process.stderr.write(`the report is not JSON: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  let built;
  try {
    assertReportV1(loaded);
    built = buildSanitizedReport(loaded, sha256(source));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    process.stderr.write(`${parsed.reportPath} is ${error.message}\n`);
    return 2;
  }
  const reportPath = join(parsed.outDir, SANITIZED_REPORT_FILE);
  const fieldsPath = join(parsed.outDir, REMOVED_FIELDS_FILE);
  let refused = false;
  try {
    for (const path of [reportPath, fieldsPath]) {
      if (existsSync(path)) {
        refused = true;
        throw new Error(`refusing to overwrite ${path}`);
      }
    }
    mkdirSync(parsed.outDir, { recursive: true });
    writeThroughTemp(fieldsPath, renderRemovedFields(built.document, built.removals));
    writeThroughTemp(reportPath, `${JSON.stringify(built.document, null, 2)}\n`);
    verifyWrittenExport({ reportPath, fieldsPath, document: built.document, removals: built.removals });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return refused ? 2 : 4;
  }
  process.stdout.write(`sanitized: ${reportPath}\nremoved fields: ${fieldsPath} (${built.removals.length} fields removed)\n`);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
