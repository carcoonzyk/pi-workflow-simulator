/**
 * The one place a JSON request's selector is resolved (delivery contract #45 §1-§2,
 * case model per contract #43 §2).
 *
 * `scenario` and `catalogId` are mutually exclusive and every surface uses this
 * function, so "same selector rules" is structural: the CLI `validate`, the CLI
 * `run` and both Codemode tools cannot disagree about what a legal call is.
 *
 * A `catalogId` resolves through the catalog index (discovery only); the returned
 * entry is then handed to the pipeline so the *actual* snapshot can be cross-checked
 * against it. No digest is trusted here.
 *
 * The case selection is not decided here either: `resolveCatalogReference` delegates
 * it to A3's `selectScenarioCase`, which owns "an embedded case plus an explicit one
 * is a duplicate selection". This module only carries the three outcomes apart -
 * resolved, a document refusal, or a wrong call.
 */
import { isAbsolute } from "node:path";
import type { CatalogIndexEntry } from "../catalog/types.ts";
import { resolveCatalogReference } from "../catalog/resolve.ts";
import type { ScenarioUsageIssue } from "../scenario/compile/usage.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";

export interface JsonRequestInput {
  readonly scenarioPath?: string | undefined;
  readonly catalogId?: string | undefined;
  readonly caseName?: string | undefined;
  readonly cwd?: string | undefined;
  readonly packageRoot: string;
}

export type ResolvedJsonRequest =
  | {
      readonly ok: true;
      /** Absolute path of the scenario file the pipeline must read. */
      readonly path: string;
      /** The case to simulate (a pack case, or null for a single scenario). */
      readonly caseName: string | null;
      /** The index entry the `catalogId` came from, or null for a path selection. */
      readonly catalog: CatalogIndexEntry | null;
    }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] }
  | { readonly ok: false; readonly usage: ScenarioUsageIssue };

function refuse(issues: readonly ValidationIssue[]): ResolvedJsonRequest {
  return { ok: false, issues };
}

/**
 * A wrong *call* in the shared issue vocabulary (`<code>: <message>`).
 *
 * Usage refusals keep A3's closed `SCENARIO_USAGE_CODES` as the leading token, so a
 * caller can still tell "you selected twice" from "the file is invalid" without the
 * outcome growing a second error channel.
 */
export function usageIssue(usage: ScenarioUsageIssue): ValidationIssue {
  return { code: "invalid-value", kind: "schema", message: `${usage.code}: ${usage.message}`, pointer: "" };
}

export function resolveJsonRequest(input: JsonRequestInput): ResolvedJsonRequest {
  const hasScenario = input.scenarioPath !== undefined;
  const hasCatalog = input.catalogId !== undefined;
  if (hasScenario && hasCatalog) {
    return refuse([
      validationIssue("invalid-value", "scenario and catalogId are mutually exclusive: give exactly one, so the run has one content identity", ""),
    ]);
  }
  if (!hasScenario && !hasCatalog) {
    return refuse([validationIssue("missing-required", "one of scenario (an absolute .scenario.json/.pack.json path) or catalogId is required", "")]);
  }
  const caseName = input.caseName ?? null;
  if (caseName !== null && caseName.trim() === "") {
    return refuse([validationIssue("invalid-value", "case must be a non-empty case name when present", "")]);
  }

  if (input.catalogId !== undefined) {
    const resolved = resolveCatalogReference({ packageRoot: input.packageRoot, catalogId: input.catalogId, caseName });
    if (!resolved.ok) return "usage" in resolved ? { ok: false, usage: resolved.usage } : refuse(resolved.issues);
    return {
      ok: true,
      path: resolved.resolved.path,
      caseName: resolved.resolved.caseName,
      catalog: resolved.resolved.entry,
    };
  }

  const path = input.scenarioPath ?? "";
  if (!isAbsolute(path)) {
    return refuse([validationIssue("invalid-path", `scenario must be an absolute path, got "${path}"; a relative path is never resolved against the shell directory`, "")]);
  }
  return { ok: true, path, caseName, catalog: null };
}
