import { JSON_SCENARIO_CONTRACT_VERSION, type JsonScenarioIdentityV2, type JsonScenarioMeta, type JsonScenarioSourceKind } from "./types.ts";

/**
 * Scenario Identity assembly (identity #42 section 1).
 *
 * The reference is `<family>/<name>` from validated meta, so a file rename never
 * changes the logical identity and a document cannot claim a reference its own
 * meta does not carry. `contractVersion` is a literal 2 here: bumping it is a
 * breaking change that must touch this file and the schema, not a document field.
 */
export function scenarioReference(meta: JsonScenarioMeta): string {
  return `${meta.family}/${meta.name}`;
}

export interface ScenarioIdentityInput {
  /** realpath of the file the bytes came from. */
  readonly path: string;
  /** sha256 of exactly those bytes. */
  readonly sha256: string;
  readonly sourceKind: JsonScenarioSourceKind;
  readonly meta: JsonScenarioMeta;
}

export function buildScenarioIdentity(input: ScenarioIdentityInput): JsonScenarioIdentityV2 {
  return {
    path: input.path,
    contractVersion: JSON_SCENARIO_CONTRACT_VERSION,
    sha256: input.sha256,
    sourceKind: input.sourceKind,
    reference: scenarioReference(input.meta),
  };
}
