/**
 * The two tools' names, in one place (pi-workflow-simulator#117 = decision #114 Q3).
 *
 * The names were never a detail of one module: `tool.ts` and `validate-tool.ts` publish
 * them, `app-drawer.ts` keys its leaf word lists by them, the App manifest advertises
 * them, `docs/tool-contract.md` documents them. Until this module each of those sites
 * carried its own literal, so a rename would have been a hand-repeated edit whose only
 * guard was a test that read the same literal back.
 *
 * This module is the golden source, and it is *deliberately* import-free: `app-drawer.ts`
 * is compiled in the strict face, and importing `tool.ts` from it would drag the
 * CLI → vendored-workflow chain into that face (the reason those keys were literals
 * until #117). A module that imports nothing cannot do that, and `app-drawer.ts` can
 * therefore key its leaf face on the constants instead of on two more literals.
 *
 * `scripts/lint-surface.mjs` (`npm run check:surface`, a `gate` leg) measures the three
 * points against this module: these constants, the names the registered definitions
 * carry, and the App manifest's `tools` list must be one set, in both directions.
 */
export const SIMULATE_WORKFLOW_TOOL_NAME = "simulate_workflow";
export const VALIDATE_WORKFLOW_SCENARIO_TOOL_NAME = "validate_workflow_scenario";
