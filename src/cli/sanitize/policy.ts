/**
 * The `sanitize` policy: what an export removes, under which name, and the
 * document that removal produces (pi-workflow-simulator#27 split this out of
 * `src/cli/sanitize.ts`, which is a barrel now).
 *
 * Everything here is enumerated rather than inferred: two local-path classes, the
 * one free-text channel the design names, and the marker grammar are constants, and
 * `buildSanitizedReport` walks one fixed key order so the removal rows read like the
 * file. The rationale for the whole subcommand is in the barrel's header.
 */
import { basename } from "node:path";
import type { ReportV1 } from "../../contracts/report.ts";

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

export const MARKER_PATTERN = /^\[removed: ([a-z-]+)(?:,[^\]]*)?\]$/u;


function marker(policy: SanitizePolicy, detail?: string): string {
  return detail === undefined ? `[removed: ${policy}]` : `[removed: ${policy}, ${detail}]`;
}

/** One path notation for the document walk and for the removal rows: they must agree. */
export function childPath(parent: string, key: string | number): string {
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
