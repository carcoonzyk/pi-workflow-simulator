/**
 * Preflight V2 (identity #42 section 3).
 *
 * The preflight keeps every piece of evidence it already had; only the scenario
 * half is replaced by the v2 identity. Rather than restating those checks here -
 * which would create a second definition of "a valid preflight" - the shared half
 * is validated by {@link validatePreflightResult} with the scenario slot replaced by
 * a constant, and the scenario half is validated once by
 * {@link validateScenarioIdentityV2}. Every fact is therefore checked exactly once.
 */
import type { PreflightResult } from "../../contracts/preflight.ts";
import { validatePreflightResult } from "../../contracts/preflight.ts";
import { contractProblems, type ContractProblem, type ContractValidationResult } from "../../contracts/validation-result.ts";
import { isRecord } from "../../contracts/primitives.ts";
import type { JsonScenarioIdentityV2 } from "../../scenario/json/types.ts";
import { validateScenarioIdentityV2 } from "./identity.ts";
import type { PreflightResultV2 } from "./types.ts";

/**
 * A value only the *shared* half is ever validated against: the V1 validator wants
 * `contractVersion: 1`, and handing it a v2 identity would make it reject a correct
 * preflight. Nothing downstream reads this; it is the price of one validator.
 */
const SHARED_HALF_ONLY = { path: "/scenario-identity-validated-separately", contractVersion: 1 } as const;

export function buildPreflightV2(preflight: PreflightResult, identity: JsonScenarioIdentityV2): PreflightResultV2 {
  return { ...preflight, scenario: identity };
}

export function validatePreflightV2(value: unknown): ContractValidationResult {
  if (!isRecord(value)) return contractProblems([{ path: "", message: "preflight must be an object" }]);
  const problems: ContractProblem[] = [...validatePreflightResult({ ...value, scenario: SHARED_HALF_ONLY }).problems];
  problems.push(...validateScenarioIdentityV2(value["scenario"], "scenario", true));
  return contractProblems(problems);
}
