import { readTarget } from "../preflight/target.ts";
import { assertPreflightOk, buildPreflight, readScenarioDefinition } from "../preflight/index.ts";
import type { PreflightResult } from "../contracts/preflight.ts";
import type { ScenarioDefinition } from "../contracts/scenario.ts";
import type { CheckContext } from "../contracts/scenario.ts";
import type { ExecutionOutcome } from "../contracts/verdict.ts";
import { createSimulationKernel, type HarnessTrailerMode, type SimulationRunResult } from "../kernel/index.ts";
import { runChecks } from "./checks.ts";
import { prepareScenarioData, type ScenarioData } from "./data.ts";
import { ScenarioTableError } from "./errors.ts";
import { createLaunchEngine } from "./launch-engine.ts";
import { partialEvidence, projectCalls, projectResultView } from "./projection.ts";
import type { ScenarioEvidence, ScenarioFault, ScenarioRunBase } from "./types.ts";
import { compareExpectation, composeVerdict } from "./verdict.ts";

/** Watchdog budget: a backstop for the simulator's own hang, never scenario timing. */
export const DEFAULT_WATCHDOG_MS = 15_000;

export interface RunScenarioInput {
  /** Path to the scenario module; relative paths resolve against `cwd`. */
  readonly scenarioPath: string;
  /**
   * Explicit run cwd. Omitting it is a named preflight refusal (the CLI's exit
   * code 2), never the shell's current directory - design #7 section 2 forbids
   * the implicit fallback because agent discovery must be reproducible.
   */
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  /**
   * The already-imported scenario module namespace. Loading a module from a path
   * needs a dynamic specifier, which the project's dispatch guard refuses
   * (`test/guards/dispatch-scanner.ts`), so the caller imports and the runner
   * validates - the same seam A3's preflight already uses.
   */
  readonly scenarioModule?: unknown;
  /** Kernel watchdog budget; only protects against the simulator's own deadlock. */
  readonly watchdogMs?: number;
  /**
   * Host-return modelling (pi-workflow-simulator#33 case 2); defaults to `host`. A leg that
   * wants to show the pre-#33 false green passes `off` explicitly instead of deleting the
   * modelling, so the faithful path stays the default everywhere.
   */
  readonly harnessTrailer?: HarnessTrailerMode;
  readonly globalConcurrencyLimit?: number;
}

export interface ScenarioRunResult extends ScenarioRunBase, ScenarioEvidence {
  readonly preflight: PreflightResult;
  /** The kernel result; null when the scenario data was refused before any run. */
  readonly kernel: SimulationRunResult | null;
}

/**
 * Runs one scenario (design #7 section 2: the single entry point).
 *
 * The order is the contract: preflight first (a refusal produces no verdict),
 * then one kernel run over the exact bytes the preflight digested, then the
 * projection, then the checks, then - and only then - the verdict and the
 * reproduction comparison.
 */
export async function runScenario(input: RunScenarioInput): Promise<ScenarioRunResult> {
  const preflight = buildPreflight({
    scenarioPath: input.scenarioPath,
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    ...(input.env === undefined ? {} : { env: input.env }),
    ...(input.homeDir === undefined ? {} : { homeDir: input.homeDir }),
    scenarioModule: input.scenarioModule,
  });
  // Throws PreflightRefusedError: a failed preflight has no verdict (design #7).
  const gated = assertPreflightOk(preflight);
  // Re-read the definition the preflight already shape-checked: the runner needs it
  // typed, and re-validating a value is a pure operation with no IO to lose.
  const definition = readScenarioDefinition(input.scenarioModule);

  const target = readTarget(gated.target.path);
  if (target.sha256 !== gated.target.sha256) {
    throw new Error(
      `target changed between preflight and run: ${gated.target.path} hashed ${gated.target.sha256} at preflight and ${target.sha256} now`,
    );
  }

  let data: ScenarioData;
  try {
    data = prepareScenarioData(definition.results, definition.controls);
  } catch (error) {
    if (!(error instanceof ScenarioTableError)) throw error;
    return refusedResult(gated, definition, { code: error.code, message: error.message });
  }

  const controller = new AbortController();
  let lastSeq = 0;
  const engine = createLaunchEngine({
    table: data.table,
    steps: data.plan.steps,
    eventNumber: () => lastSeq,
    endRun: (error) => controller.abort(error),
  });

  const kernel = createSimulationKernel({
    script: target.script,
    args: gated.args,
    launch: engine.launch,
    signal: controller.signal,
    timeoutMs: input.watchdogMs ?? DEFAULT_WATCHDOG_MS,
    ...(input.harnessTrailer === undefined ? {} : { harnessTrailer: input.harnessTrailer }),
    onTrace: (events) => {
      const last = events.at(-1);
      if (last !== undefined) lastSeq = last.seq;
    },
    ...(input.globalConcurrencyLimit === undefined ? {} : { globalConcurrencyLimit: input.globalConcurrencyLimit }),
  });

  const run = await kernel.run();
  const watchdogFired = run.outcome === "simulation-error" && run.error?.kind === "timeout" && !engine.timeoutFired;
  const faults = engine.finalize({
    outcome: run.outcome,
    unsupported: run.unsupported.length > 0,
    watchdogFired,
  });

  const outcome = executionOutcome(run, faults, engine.timeoutFired);
  const calls = projectCalls(run.calls);
  const context: CheckContext = { result: projectResultView(run, outcome), calls };
  const checks = await runChecks(definition.checks, context);
  // The verdict judges the *effective* outcome: the runner has already decided that
  // a scenario timeout is a rejected run rather than the runner's own fault.
  const verdict = composeVerdict({
    faults,
    kernelOutcome: outcome,
    unsupportedCount: run.unsupported.length,
    checks,
  });

  return {
    scenario: gated.scenario,
    target: gated.target,
    preflight: gated,
    execution: {
      outcome,
      failureKind: run.error?.kind ?? null,
      partial: partialEvidence(run.calls),
    },
    verdict,
    checks,
    expectation: compareExpectation(verdict, checks, definition.expect),
    faults,
    result: context.result,
    calls,
    rawCalls: run.rawCalls,
    controls: engine.controls(),
    kernel: run,
  };
}

/**
 * The execution boundary fact (design #4 section 4).
 *
 * A runner fault is a `simulation-error` no matter how the kernel ended. A
 * scenario timeout is the opposite case: the kernel reports it through the same
 * failure kind its own watchdog uses, so the runner - the only side that knows
 * which trigger fired - keeps it a rejected run. Everything else is the kernel's
 * own answer, unchanged.
 */
function executionOutcome(run: SimulationRunResult, faults: readonly ScenarioFault[], timeoutFired: boolean): ExecutionOutcome {
  if (faults.length > 0) return "simulation-error";
  if (timeoutFired && run.error?.kind === "timeout") return "rejected";
  return run.outcome;
}

/** A scenario whose own data is contradictory never reaches the kernel. */
function refusedResult(preflight: PreflightResult, definition: ScenarioDefinition, fault: ScenarioFault): ScenarioRunResult {
  return {
    scenario: preflight.scenario,
    target: preflight.target,
    preflight,
    execution: { outcome: "simulation-error", failureKind: null, partial: false },
    verdict: "SIMULATION_ERROR",
    checks: [],
    expectation: compareExpectation("SIMULATION_ERROR", [], definition.expect),
    faults: [fault],
    result: { outcome: "simulation-error" },
    calls: [],
    rawCalls: [],
    controls: [],
    kernel: null,
  };
}
