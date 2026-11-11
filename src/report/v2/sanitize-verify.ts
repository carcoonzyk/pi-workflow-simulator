/**
 * Read-back half of sanitizeV2 (lane A4, ticket #53).
 *
 * Three questions, all answered from the **written bytes** instead of the builder's
 * bookkeeping:
 *
 * 1. is this a sanitized copy at all (and not a report that happens to be missing
 *    fields)? - the sanitized envelope is required and `reportSchemaVersion` is
 *    forbidden;
 * 2. is the removal census exact in both directions? - every recorded row must
 *    correspond to a fact the document really lost, and every fact the document
 *    lost must be recorded. A row deleted together with its redaction cannot pass;
 * 3. did any local path survive? - every string leaf is scanned; the copy is
 *    refused rather than guessed at if one does.
 */
import { contractProblems, type ContractProblem, type ContractValidationResult } from "../../contracts/validation-result.ts";
import { isRecord, isSha256Hex } from "../../contracts/primitives.ts";
import { JSON_SCENARIO_SOURCE_KINDS } from "../../scenario/json/types.ts";
import {
  SANITIZE_V2_POLICIES,
  SANITIZED_REPORT_V2_VERSION,
  type SanitizeRemovalV2,
  type SanitizedReportV2,
} from "./sanitize.ts";

const ROW_PATTERN = /^\| \d+ \| `([^`]+)` \| `([a-z-]+)` \|/u;

function owns(value: unknown, key: string): boolean {
  return isRecord(value) && Object.hasOwn(value, key);
}

/** Every string leaf that still looks like a local absolute path. */
export function absoluteLeavesV2(value: unknown, path = "", found: string[] = []): string[] {
  if (typeof value === "string") {
    if (value.startsWith("/")) found.push(path === "" ? "(root)" : path);
    return found;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => absoluteLeavesV2(item, `${path}[${index}]`, found));
    return found;
  }
  if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) absoluteLeavesV2(item, path === "" ? key : `${path}.${key}`, found);
  }
  return found;
}

/** The facts the document no longer carries, in the order the writer records them. */
export function observedDeletions(value: unknown): readonly string[] {
  const removed: string[] = [];
  if (!isRecord(value)) return removed;
  const scenario = value["scenario"];
  if (!owns(scenario, "path")) removed.push("scenario.path");
  if (!owns(value["target"], "path")) removed.push("target.path");
  const preflight = value["preflight"];
  if (!owns(preflight, "cwd")) removed.push("preflight.cwd");
  if (!owns(isRecord(preflight) ? preflight["scenario"] : undefined, "path")) removed.push("preflight.scenario.path");
  if (!owns(isRecord(preflight) ? preflight["target"] : undefined, "path")) removed.push("preflight.target.path");
  const agents = isRecord(preflight) ? preflight["agents"] : undefined;
  if (Array.isArray(agents)) agents.forEach((agent, index) => {
    if (!owns(agent, "path")) removed.push(`preflight.agents[${index}].path`);
  });
  if (!owns(value, "artifacts")) removed.push("artifacts");
  const calls = value["calls"];
  if (Array.isArray(calls)) calls.forEach((call, index) => {
    const params = isRecord(call) ? call["params"] : undefined;
    if (!owns(params, "task")) removed.push(`calls[${index}].params.task`);
  });
  return removed;
}

function identityProblems(value: unknown, path: string, problems: ContractProblem[]): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be an object carrying the kept identity" });
    return;
  }
  for (const key of Object.keys(value)) {
    if (!["contractVersion", "sha256", "sourceKind", "reference"].includes(key)) {
      problems.push({ path: `${path}.${key}`, message: "is not part of the identity a shared copy keeps" });
    }
  }
  if (value["contractVersion"] !== 2) problems.push({ path: `${path}.contractVersion`, message: "must be 2" });
  if (!isSha256Hex(value["sha256"])) problems.push({ path: `${path}.sha256`, message: "must be a lowercase sha256 hex digest" });
  if (typeof value["sourceKind"] !== "string" || !(JSON_SCENARIO_SOURCE_KINDS as readonly string[]).includes(value["sourceKind"])) {
    problems.push({ path: `${path}.sourceKind`, message: `must be one of ${JSON_SCENARIO_SOURCE_KINDS.join(", ")}` });
  }
  if (typeof value["reference"] !== "string" || value["reference"] === "") problems.push({ path: `${path}.reference`, message: "must be the kept scenario reference" });
}

/** The census comparison, in both directions. */
function censusProblems(value: unknown, removals: readonly SanitizeRemovalV2[], problems: ContractProblem[]): void {
  const observed = observedDeletions(value);
  const recorded = new Set(removals.map((removal) => removal.path));
  const seen = new Set(observed);
  for (const path of recorded) {
    if (!seen.has(path)) problems.push({ path, message: "the removal list records this fact, but the document still carries it" });
  }
  for (const path of seen) {
    if (!recorded.has(path)) problems.push({ path, message: "the document does not carry this fact, but the removal list does not record it" });
  }
  for (const removal of removals) {
    if (!(SANITIZE_V2_POLICIES as readonly string[]).includes(removal.policy)) {
      problems.push({ path: removal.path, message: `unknown policy ${removal.policy} for a sanitizeV2 export` });
    }
  }
}

/**
 * The copy is not a report: `reportSchemaVersion` is forbidden, `scenario.path` is
 * required to be absent, and the whole `artifacts` block must be gone. A reader
 * therefore cannot mistake it for evidence, and `validateReportV2` refuses it.
 */
export function validateSanitizedReportV2(value: unknown, removals: readonly SanitizeRemovalV2[]): ContractValidationResult {
  if (!isRecord(value)) return contractProblems([{ path: "", message: "the sanitized export must be an object" }]);
  const problems: ContractProblem[] = [];
  if (value["sanitized"] !== true) problems.push({ path: "sanitized", message: "must be the literal true" });
  if (value["sanitizedReportVersion"] !== SANITIZED_REPORT_V2_VERSION) {
    problems.push({ path: "sanitizedReportVersion", message: `must be ${SANITIZED_REPORT_V2_VERSION}` });
  }
  if (value["sourceReportSchemaVersion"] !== 2) problems.push({ path: "sourceReportSchemaVersion", message: "must record the source report schema version 2" });
  if (!isSha256Hex(value["sourceReportSha256"])) problems.push({ path: "sourceReportSha256", message: "must be a lowercase sha256 hex digest" });
  if (value["reportSchemaVersion"] !== undefined) {
    problems.push({ path: "reportSchemaVersion", message: "a sanitized export must not carry the report schema version: it is not a report" });
  }
  if (value["removedFieldCount"] !== removals.length) {
    problems.push({ path: "removedFieldCount", message: `must equal the ${removals.length} recorded removals` });
  }
  identityProblems(value["scenario"], "scenario", problems);
  if (!isRecord(value["target"]) || Object.keys(value["target"]).join(",") !== "sha256") {
    problems.push({ path: "target", message: "must carry the target sha256 and nothing else" });
  }
  const preflight = value["preflight"];
  if (!isRecord(preflight)) problems.push({ path: "preflight", message: "must be an object" });
  else {
    identityProblems(preflight["scenario"], "preflight.scenario", problems);
    for (const agent of Array.isArray(preflight["agents"]) ? preflight["agents"] : []) {
      if (isRecord(agent) && Object.keys(agent).sort().join(",") !== "name,source") {
        problems.push({ path: "preflight.agents", message: "an agent must carry its name and source only" });
      }
    }
  }
  if (Array.isArray(value["calls"])) {
    value["calls"].forEach((call, index) => {
      const params = isRecord(call) ? call["params"] : undefined;
      if (isRecord(params) && Object.hasOwn(params, "task")) problems.push({ path: `calls[${index}].params.task`, message: "params.task must be deleted from a shared copy" });
    });
  }
  censusProblems(value, removals, problems);
  for (const path of absoluteLeavesV2(value)) {
    problems.push({ path, message: "the copy still carries a local absolute path; the policy did not fire here" });
  }
  return contractProblems(problems);
}

/** The human half: what was deleted, under which policy, and what stayed. */
export function renderRemovedFieldsV2(input: { readonly document: SanitizedReportV2; readonly removals: readonly SanitizeRemovalV2[] }): string {
  const { document, removals } = input;
  const rows = removals.map((removal, index) => `| ${index + 1} | \`${removal.path}\` | \`${removal.policy}\` |`);
  return `${[
    "# Removed fields",
    "",
    "This directory is a **shared copy, not evidence**: `report.sanitized.json` has no",
    "`reportSchemaVersion` on purpose, so `validateReportV2` refuses it.",
    "",
    "Unlike the ReportV1 export, nothing here was replaced by a marker: every row below",
    "was **deleted**, so not even the file name travels with the copy.",
    "",
    `- source: \`report.json\` (report schema ${document.sourceReportSchemaVersion}), sha256 \`${document.sourceReportSha256}\``,
    `- export: \`report.sanitized.json\` (sanitized report version ${document.sanitizedReportVersion})`,
    `- scenario: \`${document.scenario.reference}\` (sourceKind ${document.scenario.sourceKind}, scenario sha256 \`${document.scenario.sha256}\`)`,
    `- target sha256: \`${document.target.sha256}\``,
    `- fields deleted: **${removals.length}**`,
    "",
    "| # | field | policy |",
    "| --- | --- | --- |",
    ...rows,
    "",
    "## Policies",
    "",
    "- `local-path`: the key is deleted. The path, its basename and its directory all go.",
    "- `free-text-task`: `params.task` is deleted; it can carry a whole brief or a credential.",
    "",
    "## Kept on purpose",
    "",
    "The *summary* identity stays: `contractVersion`, `sourceKind`, `reference`, the",
    "scenario sha256, the target sha256, the predicate registry digest, the verdict and",
    "the expectation. They identify what was judged without identifying the machine.",
    "",
    "## Still unsanitized: trace.jsonl",
    "",
    "`trace.jsonl` is not part of this export; its `call.opened` events carry `params`.",
  ].join("\n")}\n`;
}

/** Reads the rows back out of the written table; a format change is a read-back failure. */
export function readRemovedFieldRowsV2(markdown: string): readonly { readonly path: string; readonly policy: string }[] {
  const rows: { path: string; policy: string }[] = [];
  for (const line of markdown.split("\n")) {
    const match = ROW_PATTERN.exec(line);
    const [, path, policy] = match ?? [];
    if (path !== undefined && policy !== undefined) rows.push({ path, policy });
  }
  return rows;
}
