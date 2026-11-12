/**
 * sanitizeV2: the shareable copy of one ReportV2 (lane A4, ticket #53).
 *
 * The policy is **deletion, not markup** (identity #42 section 4). ReportV1's
 * export replaced a path with a marker that kept the file's basename; that still
 * names the file, so the copy could be tied back to one machine by a reader who
 * knows the directory layout. Here every path-bearing key is removed outright:
 *
 * - `scenario.path`, `preflight.cwd`, `preflight.agents[].path`,
 *   `preflight.target.path` and the whole `artifacts` block disappear;
 * - `calls[].params.task` disappears (arbitrary text, design #7 section 5);
 * - the *summary identity* stays: `contractVersion`, `sourceKind`, `reference`
 *   and `sha256` for the scenario, `target.sha256`, the runtime (including the
 *   predicate registry digest), the verdict and the expectation.
 *
 * A removal is recorded only when the key was really there, so the row list is a
 * census of what the document actually lost and a second pass removes nothing.
 */
import type { ReportCall, ReportControl, ReportExecution, ReportExpectation } from "../../contracts/report.ts";
import type { CompatibilitySource } from "../../contracts/preflight.ts";
import type { SimulationVerdict } from "../../contracts/verdict.ts";
import type { JsonScenarioIdentityV2, JsonScenarioSourceKind } from "../../scenario/json/types.ts";
import type { ReportCheckV2, ReportRuntimeV2, ReportV2 } from "./types.ts";

export const SANITIZED_REPORT_V2_VERSION = 2;

/** The scenario identity a shared copy keeps: never the `path`. */
export interface SanitizedScenarioIdentityV2 {
  readonly contractVersion: JsonScenarioIdentityV2["contractVersion"];
  readonly sha256: string;
  readonly sourceKind: JsonScenarioSourceKind;
  readonly reference: string;
}

/** Preflight with every local path removed; the evidence that is not a path stays. */
export interface SanitizedPreflightV2 {
  readonly status: "ok" | "failed";
  readonly agentScope: string;
  readonly agentsDigest: string;
  readonly agents: readonly { readonly name: string; readonly source: string }[];
  readonly spawnBudget: { readonly limit: number; readonly required: number };
  readonly args: Readonly<Record<string, unknown>>;
  readonly target: { readonly sha256: string };
  readonly scenario: SanitizedScenarioIdentityV2;
  readonly compatibilitySource: CompatibilitySource;
  readonly errors: readonly { readonly kind: string; readonly message: string }[];
}

export interface SanitizedReportV2 {
  readonly sanitized: true;
  readonly sanitizedReportVersion: 2;
  readonly sourceReportSchemaVersion: 2;
  readonly sourceReportSha256: string;
  readonly removedFieldCount: number;
  readonly scenario: SanitizedScenarioIdentityV2;
  readonly target: { readonly sha256: string };
  readonly runtime: ReportRuntimeV2;
  readonly preflight: SanitizedPreflightV2;
  readonly calls: readonly ReportCall[];
  readonly controls: readonly ReportControl[];
  readonly checks: readonly ReportCheckV2[];
  readonly execution: ReportExecution;
  readonly verdict: SimulationVerdict;
  readonly expectation: ReportExpectation;
}

export const SANITIZE_V2_POLICIES = ["local-path", "free-text-task"] as const;
export type SanitizeV2Policy = (typeof SANITIZE_V2_POLICIES)[number];

/** One deleted fact, recorded so a reader can audit the policy that fired. */
export interface SanitizeRemovalV2 {
  readonly path: string;
  readonly policy: SanitizeV2Policy;
}

export interface SanitizeBuildV2 {
  readonly document: SanitizedReportV2;
  readonly removals: readonly SanitizeRemovalV2[];
}

type Row = Record<string, unknown>;

function has(value: unknown, key: string): boolean {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key);
}

/** The kept scenario identity; a re-export of an already-sanitized copy stays a no-op. */
function sanitizedIdentity(identity: JsonScenarioIdentityV2): SanitizedScenarioIdentityV2 {
  return {
    contractVersion: identity.contractVersion,
    sha256: identity.sha256,
    sourceKind: identity.sourceKind,
    reference: identity.reference,
  };
}

function sanitizedPreflight(report: ReportV2, removals: SanitizeRemovalV2[]): SanitizedPreflightV2 {
  // SAFETY: this is a *key census*, not a typed read: the object is walked by key
  // name to decide which keys to drop, so the subset that exists is discovered at
  // run time. Re-exporting an already-sanitized copy relies on the same walk (its
  // path-bearing keys are already absent), which is why the walk must not assume
  // them.
  const preflight = report.preflight as unknown as Row;
  const note = (path: string): void => {
    removals.push({ path, policy: "local-path" });
  };
  if (has(preflight, "cwd")) note("preflight.cwd");
  if (has(preflight.scenario, "path")) note("preflight.scenario.path");
  if (has(preflight.target, "path")) note("preflight.target.path");
  const agents = report.preflight.agents.map((agent, index) => {
    if (has(agent, "path")) note(`preflight.agents[${index}].path`);
    return { name: agent.name, source: agent.source };
  });
  return {
    status: report.preflight.status,
    agentScope: report.preflight.agentScope,
    agentsDigest: report.preflight.agentsDigest,
    agents,
    spawnBudget: { limit: report.preflight.spawnBudget.limit, required: report.preflight.spawnBudget.required },
    args: report.preflight.args,
    target: { sha256: report.preflight.target.sha256 },
    scenario: sanitizedIdentity(report.preflight.scenario),
    compatibilitySource: report.preflight.compatibilitySource,
    errors: report.preflight.errors.map((error) => ({ kind: error.kind, message: error.message })),
  };
}

function sanitizedCalls(report: ReportV2, removals: SanitizeRemovalV2[]): readonly ReportCall[] {
  return report.calls.map((call, index) => {
    // SAFETY: same key census as `sanitizedPreflight`: `params` is free-form data, so
    // "does this call carry a task?" is a run-time key question, not a typed one.
    const params = call.params as unknown as Row;
    if (!has(params, "task")) return call;
    removals.push({ path: `calls[${index}].params.task`, policy: "free-text-task" });
    const { task: _dropped, ...rest } = params;
    return { ...call, params: rest };
  });
}

export function sanitizeReportV2(report: ReportV2, sourceReportSha256: string): SanitizeBuildV2 {
  const removals: SanitizeRemovalV2[] = [];
  const scenario = sanitizedIdentity(report.scenario);
  if (has(report.scenario, "path")) removals.push({ path: "scenario.path", policy: "local-path" });
  if (has(report.target, "path")) removals.push({ path: "target.path", policy: "local-path" });
  const preflight = sanitizedPreflight(report, removals);
  const calls = sanitizedCalls(report, removals);
  if (has(report, "artifacts")) removals.push({ path: "artifacts", policy: "local-path" });

  return {
    document: {
      sanitized: true,
      sanitizedReportVersion: SANITIZED_REPORT_V2_VERSION,
      sourceReportSchemaVersion: 2,
      sourceReportSha256,
      removedFieldCount: removals.length,
      scenario,
      target: { sha256: report.target.sha256 },
      runtime: report.runtime,
      preflight,
      calls,
      controls: report.controls,
      checks: report.checks,
      execution: report.execution,
      verdict: report.verdict,
      expectation: report.expectation,
    },
    removals,
  };
}
