import type { ControlStep, InvariantCheck, ReproductionExpectation, ResultEntry } from "../../src/contracts/scenario.ts";
import { runScenario, type ScenarioRunResult } from "../../src/scenario/index.ts";
import { makePreflightFixture, type PreflightFixture } from "../preflight/fixtures.ts";

/**
 * Scenario harness (lane B0, pi-workflow-simulator#21).
 *
 * Every case gets a fresh root under /mnt/tmp with its own agent catalog, so a
 * run can never pass because the developer's real ~/.pi happened to be readable.
 * The target script is rewritten per case and the scenario namespace is built
 * from the same fixture, which keeps the target digest honest.
 */
export interface ScenarioSpec {
  readonly script: string;
  readonly results: readonly ResultEntry[];
  readonly controls?: readonly ControlStep[];
  readonly checks?: Readonly<Record<string, InvariantCheck>>;
  readonly expect?: ReproductionExpectation;
  readonly args?: Record<string, unknown>;
  readonly watchdogMs?: number;
}

export interface ScenarioHarness {
  readonly fixture: PreflightFixture;
  /** Writes the target bytes, then runs one scenario over them. */
  readonly run: (spec: ScenarioSpec) => Promise<ScenarioRunResult>;
  dispose(): void;
}

export function scenarioHarness(): ScenarioHarness {
  const fixture = makePreflightFixture({ script: "// placeholder target\n" });
  return {
    fixture,
    run(spec) {
      fixture.writeTarget(spec.script);
      return runScenario({
        scenarioPath: fixture.scenarioPath,
        cwd: fixture.cwd,
        homeDir: fixture.homeDir,
        env: fixture.env,
        definition: fixture.definition({
          args: spec.args ?? {},
          results: spec.results,
          ...(spec.controls === undefined ? {} : { controls: spec.controls }),
          checks: spec.checks ?? {},
          expect: spec.expect ?? { verdict: "PASS" },
        }),
        watchdogMs: spec.watchdogMs ?? 4000,
      });
    },
    dispose: () => fixture.dispose(),
  };
}

/** Fault codes in report order (the runner appends them deterministically). */
export function faultCodes(result: ScenarioRunResult): string[] {
  return result.faults.map((fault) => fault.code);
}

/** Sorted fault codes, for cases whose evidence carries more than one defect. */
export function sortedFaultCodes(result: ScenarioRunResult): string[] {
  return faultCodes(result).sort();
}

/** One worker child result, the ordinary successful shape. */
export function delivered(output: string): { ok: true; output: string } {
  return { ok: true, output };
}

/** A launch of `key` with a distinct task, so the kernel sees a new fingerprint. */
export function runCall(key: string, task: string): string {
  return `await runs.run("${key}", { agent: "worker", task: "${task}" })`;
}
