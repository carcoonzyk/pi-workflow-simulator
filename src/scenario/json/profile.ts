import { sep } from "node:path";
import { validationIssue, type ValidationIssue } from "./issues.ts";
import type { JsonScenarioSourceKind } from "./types.ts";

/**
 * Validation Profile derivation (contract #38 section 4, lifecycle #40 section 1).
 *
 * The document never reports its own profile: it is derived from the realpath.
 * `scenarios/drafts` is the draft profile; `scenarios/candidates` and
 * `scenarios/catalog` share the catalog profile and `sourceKind: "catalog"`
 * (promotion moves bytes between the two, so the sha and reference must survive).
 * Anything else is refused instead of guessed.
 */
const DIRECTORY_PROFILES: Readonly<Record<string, JsonScenarioSourceKind>> = {
  drafts: "draft",
  candidates: "catalog",
  catalog: "catalog",
};

export type ScenarioProfileResult =
  | { readonly ok: true; readonly sourceKind: JsonScenarioSourceKind }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export function deriveScenarioProfile(realPath: string): ScenarioProfileResult {
  const segments = realPath.split(sep);
  for (let index = segments.length - 2; index >= 0; index -= 1) {
    if (segments[index] !== "scenarios") continue;
    const sourceKind = DIRECTORY_PROFILES[segments[index + 1] ?? ""];
    if (sourceKind !== undefined) return { ok: true, sourceKind };
  }
  return {
    ok: false,
    issues: [
      validationIssue(
        "unknown-profile",
        `${JSON.stringify(realPath)} is not under scenarios/drafts, scenarios/candidates or scenarios/catalog, so its validation profile cannot be derived`,
        "",
      ),
    ],
  };
}
