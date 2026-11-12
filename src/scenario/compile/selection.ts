/**
 * Scenario/Case selection (contract #43 section 2, delivery contract #45 section 1).
 *
 * Three addressing facts must agree, and the simulator refuses instead of
 * guessing: which document kind was read, whether the caller supplied a case, and
 * whether a catalogId already embedded one. Every refusal below is a *usage* error
 * (the call is wrong), not a validation issue (the file is wrong), which is why
 * they carry the closed `SCENARIO_USAGE_CODES` vocabulary rather than A1's issue
 * codes.
 *
 * The check order is fixed:
 *
 * 1. a catalogId must parse (its case is the *embedded* selection);
 * 2. an embedded case plus an explicit one is a double selection;
 * 3. a single scenario has no cases at all;
 * 4. a pack needs exactly one case, and it must be declared.
 */
import { parseCaseReference } from "./reference.ts";
import { scenarioUsage, type ScenarioUsageIssue } from "./usage.ts";

export type ScenarioDocumentKind = "single" | "pack";

/**
 * `.pack.json` is a Scenario Pack, `.scenario.json` a single scenario, anything else
 * is not A3's source, and since the hard cutover (pi-workflow-simulator#68) there is no other
 * path: the CLI refuses it by name as `scenario.unsupported-format` before A3 is reached.
 */
export function documentKindOf(path: string): ScenarioDocumentKind | null {
  if (path.endsWith(".pack.json")) return "pack";
  if (path.endsWith(".scenario.json")) return "single";
  return null;
}

export interface CaseSelectionInput {
  readonly documentKind: ScenarioDocumentKind;
  /** catalogId text when the caller addressed a reference; null/absent for a path. */
  readonly catalogReference?: string | undefined;
  /** Explicit `--case` / Codemode `case` value. */
  readonly case?: string | undefined;
  /** Pack case names, when the pack has already been loaded. */
  readonly caseNames?: readonly string[] | null;
}

export type CaseSelection =
  | { readonly ok: true; readonly caseName: string | null }
  | { readonly ok: false; readonly issue: ScenarioUsageIssue };

/** Steps 1-2: the catalogId prefix decides whether one case is already selected. */
function resolveRequestedCase(input: CaseSelectionInput): CaseSelection {
  if (input.catalogReference === undefined) return { ok: true, caseName: input.case ?? null };

  const parsed = parseCaseReference(input.catalogReference);
  if (!parsed.ok) return { ok: false, issue: parsed.issue };

  const embedded = parsed.reference.caseName;
  if (embedded !== null && input.case !== undefined) {
    return {
      ok: false,
      issue: scenarioUsage(
        "duplicate-case-selection",
        "catalogId " +
          JSON.stringify(input.catalogReference) +
          " already names case '" +
          embedded +
          "'; a second case selection cannot pick a different one",
      ),
    };
  }
  return { ok: true, caseName: input.case ?? embedded };
}

/** Steps 3-4: the document kind decides whether a case is required, allowed, known. */
function requireCaseForKind(input: CaseSelectionInput, selected: string | null): CaseSelection {
  if (input.documentKind === "single") {
    if (selected === null) return { ok: true, caseName: null };
    return {
      ok: false,
      issue: scenarioUsage(
        "case-not-allowed",
        JSON.stringify(selected) +
          " was selected, but a .scenario.json is one scenario: only a .pack.json carries cases",
      ),
    };
  }

  if (selected === null) {
    return {
      ok: false,
      issue: scenarioUsage(
        "case-required",
        "a .pack.json holds two or more carrier cases; select exactly one with case=<name> (a run is always one case)",
      ),
    };
  }

  const declared = input.caseNames;
  if (declared !== undefined && declared !== null && !declared.includes(selected)) {
    const available = declared.length === 0 ? "no selectable case" : declared.join(", ");
    return {
      ok: false,
      issue: scenarioUsage(
        "unknown-case",
        "case " + JSON.stringify(selected) + " is not declared by this pack, which declares: " + available,
      ),
    };
  }
  return { ok: true, caseName: selected };
}

export function selectScenarioCase(input: CaseSelectionInput): CaseSelection {
  const resolved = resolveRequestedCase(input);
  if (!resolved.ok) return resolved;
  return requireCaseForKind(input, resolved.caseName);
}
