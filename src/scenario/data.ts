import type { ControlStep, ResultEntry } from "../contracts/scenario.ts";
import { parseControlSteps, type ControlPlan } from "./control.ts";
import { createResultTable, type ResultTable } from "./table.ts";

/** Assembled, validated scenario data: the single seam the runner and tests share. */
export interface ScenarioData {
  readonly table: ResultTable;
  readonly plan: ControlPlan;
}

/**
 * Validates the result table and the control steps against each other.
 *
 * Order matters and lives in exactly one place: the entries decide which
 * selectors exist, the control steps may only name those selectors, and the
 * selectors the steps mention are what makes a launch "controlled" (design #3
 * section 3: referenced by *any* control field, therefore never auto-completed).
 */
export function prepareScenarioData(
  results: readonly ResultEntry[],
  controls: readonly ControlStep[] | undefined,
): ScenarioData {
  const unchecked = createResultTable(results, new Set<string>());
  const selectors = new Set(unchecked.records().map((record) => record.selector));
  const plan = parseControlSteps(controls, selectors);
  // Second pass only to attach the controlled set; the entries were validated above.
  return { table: createResultTable(results, plan.controlled), plan };
}
