/**
 * In-process CLI harness (pi-workflow-simulator#95, S4d CLI wave).
 *
 * The published CLI entry is `main(argv, seams)`: the exit code is what a shell sees,
 * and `seams.onResult` is the structured result `--json` would have printed. The
 * command-level functions (`runCli`, `runSanitizeCli`, `runValidateCli`) are the
 * entry's own inner halves and are no longer exported, so a test that wants the
 * outcome object asks the entry for it instead of importing the implementation.
 *
 * This module is a test fixture, not a second production surface: it only shapes the
 * entry's own seams into the result object the existing tests already assert on, so
 * "the CLI says X" keeps meaning the same thing after the narrowing.
 *
 * Every call also checks the entry's own invariant - the code the shell would get and
 * the code the structured outcome declares are the same number - so a harness that
 * reads the outcome cannot go blind to a broken return value.
 */
import { main } from "../../src/cli/index.ts";
import { sanitizeMain } from "../../src/cli/sanitize.ts";
import { validateMain } from "../../src/cli/validate.ts";
import type { SimulationOutcome } from "../../src/report/index.ts";

export interface CliIo {
  readonly write: (text: string) => void;
  readonly writeError: (text: string) => void;
}

/** Everything the run command lets a caller inject (the bin injects nothing). */
export interface RunSeams {
  readonly argv: readonly string[];
  readonly io?: CliIo;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly packageRoot?: string;
  readonly watchdogMs?: number;
  readonly runId?: string;
  readonly now?: Date;
  readonly artifactsRoot?: string;
}

export interface CliResult<T> {
  readonly exitCode: number;
  readonly outcome: T;
}

export interface SanitizeRun {
  readonly exitCode: number;
  readonly dir: string | null;
  readonly removedFieldCount: number;
  readonly message: string;
}

export interface ValidateRun {
  readonly exitCode: number;
  readonly outcome: unknown;
}

/** A box, because a callback assignment is invisible to control-flow narrowing. */
interface Box<T> {
  value?: T;
}

function sameExitCode(seen: number, declared: number): void {
  if (declared !== seen) throw new Error("the entry returned exit " + seen + " but the outcome declares " + declared);
}

/** `runCli` as the entry now serves it: exit code plus the structured outcome. */
export async function runCli(input: RunSeams): Promise<CliResult<SimulationOutcome | null>> {
  const { argv, ...seams } = input;
  const box: Box<CliResult<SimulationOutcome | null>> = {};
  const exitCode = await main(argv, {
    ...seams,
    onResult: (value) => {
      box.value = value;
    },
  });
  const result = box.value;
  if (result === undefined) return { exitCode, outcome: null };
  sameExitCode(exitCode, result.outcome === null ? result.exitCode : result.outcome.exitCode);
  return { exitCode, outcome: result.outcome };
}

/** `runSanitizeCli` as `sanitizeMain` now serves it. */
export async function runSanitizeCli(input: { readonly argv: readonly string[]; readonly io?: CliIo }): Promise<SanitizeRun> {
  const box: Box<SanitizeRun> = {};
  const exitCode = await sanitizeMain(input.argv, {
    ...(input.io === undefined ? {} : { io: input.io }),
    onResult: (value) => {
      box.value = value;
    },
  });
  const result = box.value;
  if (result === undefined) return { exitCode, dir: null, removedFieldCount: 0, message: "" };
  sameExitCode(exitCode, result.exitCode);
  return result;
}

/** `runValidateCli` as `validateMain` now serves it. */
export async function runValidateCli(input: {
  readonly argv: readonly string[];
  readonly io?: CliIo;
  readonly packageRoot?: string;
}): Promise<ValidateRun> {
  const box: Box<ValidateRun> = {};
  const exitCode = await validateMain(input.argv, {
    ...(input.io === undefined ? {} : { io: input.io }),
    ...(input.packageRoot === undefined ? {} : { packageRoot: input.packageRoot }),
    onResult: (value) => {
      box.value = value;
    },
  });
  const result = box.value;
  if (result === undefined) return { exitCode, outcome: null };
  sameExitCode(exitCode, result.exitCode);
  return result;
}
