/**
 * The one place a JSON request's selector is resolved (delivery contract #45 §1-§2).
 *
 * `scenario` and `catalogId` are mutually exclusive and both surface use this
 * function, so "same selector rules" is structural: the CLI `validate`, the CLI
 * `run` and both Codemode tools cannot disagree about what a legal call is.
 *
 * A `catalogId` resolves through the catalog index (discovery only); the returned
 * `catalog` entry is then handed to the pipeline so the *actual* snapshot can be
 * cross-checked against it. No digest is trusted here.
 */
import { isAbsolute } from "node:path";
import type { CatalogIndexEntry } from "../catalog/types.ts";
import { resolveCatalogReference } from "../catalog/resolve.ts";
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
      readonly caseName: string | null;
      /** The index entry the `catalogId` came from, or null for a path selection. */
      readonly catalog: CatalogIndexEntry | null;
    }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

function refuse(issues: readonly ValidationIssue[]): ResolvedJsonRequest {
  return { ok: false, issues };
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
    const resolved = resolveCatalogReference({ packageRoot: input.packageRoot, catalogId: input.catalogId });
    if (!resolved.ok) return refuse(resolved.issues);
    return { ok: true, path: resolved.resolved.path, caseName, catalog: resolved.resolved.entry };
  }

  const path = input.scenarioPath ?? "";
  if (!isAbsolute(path)) {
    return refuse([validationIssue("invalid-path", `scenario must be an absolute path, got "${path}"; a relative path is never resolved against the shell directory`, "")]);
  }
  return { ok: true, path, caseName, catalog: null };
}
