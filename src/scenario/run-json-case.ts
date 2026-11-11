/**
 * Run one JSON scenario case through the existing pipeline (lane A3).
 *
 * Order is the contract (#42 section 2, #45 section 2): compile the selected
 * snapshot, resolve the actual cwd (caller > `scenario.context.cwd` > named
 * refusal), then `runScenario` - which preflights the target bytes, runs exactly
 * one kernel simulation over the Fake Launch table, evaluates the compiled checks
 * and composes the verdict. Nothing here re-reads the scenario file.
 *
 * Exactly one case is simulated per call; a pack is never run implicitly
 * (contract #43 section 2). The four outcomes are a tagged union so a caller maps
 * them to exit codes without catching anything but genuinely unexpected faults:
 * `usage-error` (exit 2, wrong call), `invalid` (exit 2, refused bytes),
 * `preflight-refused` (exit 2, the run may not start) and `ran` (the verdict owns
 * the result from here).
 */
import type { PreflightError } from "../contracts/preflight.ts";
import { compileScenarioCase, type CompiledScenarioCase, type ScenarioUsageIssue } from "./compile/index.ts";
import type { ValidationIssue } from "./json/issues.ts";
import { resolveScenarioCwd } from "./json/index.ts";
import { PreflightRefusedError } from "../preflight/index.ts";
import { runScenario, type ScenarioRunResult } from "./index.ts";

export interface RunJsonScenarioInput {
  readonly path: string;
  /** Pack case name; a single scenario must not carry one. */
  readonly case?: string | undefined;
  /** Explicit run cwd; omitting it falls back to `scenario.context.cwd`, never the shell. */
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly homeDir?: string | undefined;
  readonly watchdogMs?: number | undefined;
}

export interface RanScenarioCase {
  readonly scenario: CompiledScenarioCase;
  readonly cwd: string;
  readonly cwdSource: "caller" | "scenario";
  readonly run: ScenarioRunResult;
}

export type RunJsonScenarioOutcome =
  | { readonly status: "usage-error"; readonly usage: ScenarioUsageIssue }
  | { readonly status: "invalid"; readonly issues: readonly ValidationIssue[] }
  | { readonly status: "preflight-refused"; readonly errors: readonly PreflightError[] }
  | { readonly status: "ran"; readonly result: RanScenarioCase };

export async function runJsonScenarioCase(input: RunJsonScenarioInput): Promise<RunJsonScenarioOutcome> {
  const compiled = compileScenarioCase({
    path: input.path,
    ...(input.case === undefined ? {} : { case: input.case }),
  });
  if (compiled.status === "usage-error") return { status: "usage-error", usage: compiled.usage };
  if (compiled.status === "invalid") return { status: "invalid", issues: compiled.issues };

  const scenario = compiled.scenario;
  const cwdResolution = resolveScenarioCwd({ callerCwd: input.cwd, document: scenario.document });
  if (!cwdResolution.ok) return { status: "invalid", issues: cwdResolution.issues };

  try {
    const run = await runScenario({
      scenarioPath: scenario.identity.path,
      cwd: cwdResolution.cwd,
      ...(input.env === undefined ? {} : { env: input.env }),
      ...(input.homeDir === undefined ? {} : { homeDir: input.homeDir }),
      ...(input.watchdogMs === undefined ? {} : { watchdogMs: input.watchdogMs }),
      scenarioModule: { default: scenario.definition },
    });
    return {
      status: "ran",
      result: { scenario, cwd: cwdResolution.cwd, cwdSource: cwdResolution.source, run },
    };
  } catch (error) {
    if (error instanceof PreflightRefusedError) return { status: "preflight-refused", errors: error.errors };
    throw error;
  }
}
