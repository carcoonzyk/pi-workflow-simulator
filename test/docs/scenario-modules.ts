/**
 * Catalog-backed scenario definitions for the incident ledger
 * (C1 pi-workflow-simulator#24; repointed to the JSON carriers by #63).
 *
 * The ledger used to map a legacy `scenarios/rN/<stem>.ts` module to its own
 * `ScenarioDefinition`. Those modules are gone: every leg is now a catalog carrier,
 * so the definition comes from the *same* compiler `validate` and `run` call
 * (`compileScenarioCase`). Nothing here re-implements the document semantics - a
 * carrier that no longer compiles is a named failure, not an empty map entry.
 */
import { join } from "node:path";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import { compileScenarioCase } from "../../src/scenario/compile/index.ts";

/** Repository root, derived from this module's own location. */
const REPO_ROOT = join(import.meta.dirname, "..", "..");

/** One ledger leg, as the lookup needs it. */
export interface LegRef {
  readonly id: string;
  /** Repo-relative POSIX path of the catalog document. */
  readonly scenarioPath: string;
  /** Pack case name; absent for a single-scenario document. */
  readonly caseName?: string;
}

/**
 * The compiled definition of one leg.
 *
 * Throws when the document refuses its own case, which is the ledger's defect: the
 * leg claims a scenario that the product itself will not compile.
 */
export function definitionOf(leg: LegRef): ScenarioDefinition {
  const compiled = compileScenarioCase({
    path: join(REPO_ROOT, leg.scenarioPath),
    ...(leg.caseName === undefined ? {} : { case: leg.caseName }),
  });
  if (compiled.status !== "compiled") {
    const detail = compiled.status === "invalid" ? JSON.stringify(compiled.issues) : JSON.stringify(compiled.usage);
    throw new Error(
      leg.id + ": the ledger names " + leg.scenarioPath + (leg.caseName === undefined ? "" : " case " + leg.caseName) +
        ", which the compiler refuses (" + compiled.status + ": " + detail + ")",
    );
  }
  return compiled.scenario.definition;
}
