import type { KernelLaunch } from "../../src/kernel/launch-bridge.ts";
import type { ControlStep, ResultEntry } from "../../src/contracts/scenario.ts";
import { createLaunchEngine, type LaunchEngine } from "../../src/scenario/launch-engine.ts";
import { prepareScenarioData } from "../../src/scenario/data.ts";

/**
 * The production launch engine, exposed as a bare kernel launch (lane B0,
 * pi-workflow-simulator#21).
 *
 * The differential leg needs the engine without a scenario file, cwd or
 * preflight, because what it compares is the engine's *observable behaviour*
 * against A3's reference table leg - same kernel, same script, only the launch
 * source differs. Nothing here reaches a child either.
 */
export interface EngineLeg {
  readonly launch: KernelLaunch;
  readonly engine: LaunchEngine;
}

export function engineLeg(results: readonly ResultEntry[], controls: readonly ControlStep[] = []): EngineLeg {
  const { table, plan } = prepareScenarioData(results, controls);
  const engine = createLaunchEngine({
    table,
    steps: plan.steps,
    // A bare leg has no control records to date; the runner supplies the seq source.
    eventNumber: () => 0,
    endRun: (error) => {
      throw error;
    },
  });
  return { launch: engine.launch, engine };
}
