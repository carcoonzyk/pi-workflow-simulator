/**
 * Typed scenario fixture helper for the end-to-end self-test tree
 * (pi-workflow-simulator#68).
 *
 * These fixtures used to call the product's `defineScenario`, which validated a
 * module namespace *at runtime* because the product loaded scenario modules from a
 * path. That loader is gone (its ESM cache was defect #36), so the runtime shape check
 * has no caller in production and was deleted with it.
 *
 * What is left for a fixture is the type: `ScenarioDefinition`
 * (`src/contracts/scenario.ts`) is the same shape the JSON compiler emits, and the
 * parameter annotation below makes every literal in `scenarios/e2e/**` type-check
 * against it. The production *runtime* refusal did not disappear either - it moved to
 * where the bytes now arrive: the A1 JSON schema (`schemas/v2/**`), exercised by
 * `test/scenario/json/schema.test.ts`.
 *
 * This file lives in the fixture tree on purpose: it is a test asset, not a product
 * API, and `test/guards/no-legacy-scenario-path.test.ts` pins that the product has no
 * second `ScenarioDefinition` producer.
 */
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";

export function defineScenario(definition: ScenarioDefinition): ScenarioDefinition {
  return definition;
}
