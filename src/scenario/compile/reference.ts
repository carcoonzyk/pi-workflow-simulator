/**
 * Scenario / Carrier Case reference grammar (contract #43 section 2).
 *
 * A single scenario is referenced as `<family>/<name>`; one pack case as
 * `<family>/<carrier>--<case.name>`. The separator cannot collide with a kebab
 * segment because a segment never contains two consecutive hyphens, so parsing is
 * unambiguous rather than "last dash wins".
 */
import { scenarioUsage, type ScenarioUsageIssue } from "./usage.ts";

const KEBAB = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const FAMILY = `${KEBAB}(?:\\.${KEBAB})*`;

export const SCENARIO_REFERENCE_PATTERN = `^${FAMILY}/${KEBAB}$`;
export const PACK_REFERENCE_PATTERN = `^${FAMILY}/${KEBAB}--${KEBAB}$`;
/** Either grammar, for evidence fields (`teeth.controls[].scenario`) that may name both. */
export const SCENARIO_OR_CASE_REFERENCE_PATTERN = `^${FAMILY}/${KEBAB}(?:--${KEBAB})?$`;

const SCENARIO_REFERENCE = new RegExp(SCENARIO_REFERENCE_PATTERN, "u");
const PACK_REFERENCE = new RegExp(PACK_REFERENCE_PATTERN, "u");

/** The one place the `<carrier>--<case>` name segment is spelled. */
export function packCaseName(carrier: string, caseName: string): string {
  return `${carrier}--${caseName}`;
}

/** The one place a pack case reference is spelled. */
export function packCaseReference(family: string, carrier: string, caseName: string): string {
  return `${family}/${packCaseName(carrier, caseName)}`;
}

export interface ParsedCaseReference {
  readonly family: string;
  readonly carrier: string;
  /** Case name when the reference names a pack case; null for a single scenario. */
  readonly caseName: string | null;
}

export type CaseReferenceParse =
  | { readonly ok: true; readonly reference: ParsedCaseReference }
  | { readonly ok: false; readonly issue: ScenarioUsageIssue };

function split(reference: string): { family: string; name: string } | null {
  const parts = reference.split("/");
  if (parts.length !== 2) return null;
  const [family, name] = parts as [string, string];
  return { family, name };
}

/** Parses either grammar; `invalid-case-reference` names the two legal shapes. */
export function parseCaseReference(reference: string): CaseReferenceParse {
  const parts = split(reference);
  if (parts === null) {
    return {
      ok: false,
      issue: scenarioUsage("invalid-case-reference", `scenario reference ${JSON.stringify(reference)} must be <family>/<name> or <family>/<carrier>--<case>`),
    };
  }
  if (SCENARIO_REFERENCE.test(reference)) {
    return { ok: true, reference: { family: parts.family, carrier: parts.name, caseName: null } };
  }
  if (PACK_REFERENCE.test(reference)) {
    const at = parts.name.indexOf("--");
    return {
      ok: true,
      reference: { family: parts.family, carrier: parts.name.slice(0, at), caseName: parts.name.slice(at + 2) },
    };
  }
  return {
    ok: false,
    issue: scenarioUsage(
      "invalid-case-reference",
      `scenario reference ${JSON.stringify(reference)} must be <family>/<name> or <family>/<carrier>--<case>, with kebab-case segments`,
    ),
  };
}
