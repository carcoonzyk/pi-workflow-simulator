/**
 * The `pi-workflow-simulator` CLI (lane B2, pi-workflow-simulator#20 item 2).
 *
 * ```bash
 * pi-workflow-simulator run /absolute/scenario.ts --cwd /absolute/project [--json]
 * ```
 *
 * The command is an adapter: parse, call {@link simulate}, print, return an exit
 * code from design #7 section 4. It owns no simulation logic and no report logic,
 * so the Codemode tool cannot drift away from it - both call the same function.
 *
 * The cwd rule is the interesting part. It is never taken from `process.cwd()`:
 * `--cwd` is passed through as given, and when it is absent the scenario's own
 * `context.cwd` is used. If neither exists the preflight refuses (exit 2), because
 * agent discovery and therefore `agentsDigest` would otherwise depend on whichever
 * directory the caller happened to be in (design #7 section 2).
 */
import type { SimulationExitCode } from "../report/index.ts";
import { describeOutcome, type SimulationOutcome } from "../report/index.ts";
import { USAGE_TEXT, parseCliArgs, type ParsedCli } from "./args.ts";
import { simulate, type SimulationRequest } from "./simulation.ts";

export interface CliIo {
  readonly write: (text: string) => void;
  readonly writeError: (text: string) => void;
}

export interface RunCliInput extends Omit<SimulationRequest, "scenarioPath"> {
  readonly argv: readonly string[];
  readonly io?: CliIo;
}

export interface CliResult {
  readonly exitCode: SimulationExitCode;
  /** Null for `--help` and for usage errors: no run was attempted. */
  readonly outcome: SimulationOutcome | null;
}

const STDIO: CliIo = {
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    process.stderr.write(text);
  },
};

/** Human-facing lines; every value is already in the structured outcome. */
export function renderCliOutcome(outcome: SimulationOutcome): string {
  const lines = [`outcome: ${outcome.outcomeCategory} (exit ${outcome.exitCode})`];
  if (outcome.verdict !== null) lines.push(`verdict: ${outcome.verdict}`);
  if (outcome.expectationMatched !== null) lines.push(`expectation matched: ${outcome.expectationMatched}`);
  if (outcome.failedChecks.length > 0) lines.push(`failed checks: ${outcome.failedChecks.join(", ")}`);
  if (outcome.faultCodes.length > 0) lines.push(`runner faults: ${outcome.faultCodes.join(", ")}`);
  lines.push(`checks: ${outcome.checks.passed} passed, ${outcome.checks.failed} failed, ${outcome.checks.error} error; launches: ${outcome.calls}`);
  lines.push(describeOutcome(outcome));
  if (outcome.artifacts !== null) {
    lines.push(`report: ${outcome.artifacts.reportPath}`);
    lines.push(`trace: ${outcome.artifacts.tracePath}`);
    lines.push(`summary: ${outcome.artifacts.summaryPath}`);
  }
  return `${lines.join("\n")}\n`;
}

function immediate(parsed: ParsedCli, io: CliIo): CliResult | null {
  if (parsed.kind === "help") {
    io.write(`${USAGE_TEXT}\n`);
    return { exitCode: 0, outcome: null };
  }
  if (parsed.kind === "usage-error") {
    io.writeError(`${parsed.message}\n\n${USAGE_TEXT}\n`);
    return { exitCode: 2, outcome: null };
  }
  return null;
}

export async function runCli(input: RunCliInput): Promise<CliResult> {
  const io = input.io ?? STDIO;
  const parsed = parseCliArgs(input.argv);
  const short = immediate(parsed, io);
  if (short !== null) return short;
  if (parsed.kind !== "run") return { exitCode: 2, outcome: null };

  const outcome = await simulate({
    scenarioPath: parsed.scenarioPath,
    ...(parsed.cwd === null ? {} : { cwd: parsed.cwd }),
    ...(input.scenarioModule === undefined ? {} : { scenarioModule: input.scenarioModule }),
    ...(input.env === undefined ? {} : { env: input.env }),
    ...(input.homeDir === undefined ? {} : { homeDir: input.homeDir }),
    ...(input.watchdogMs === undefined ? {} : { watchdogMs: input.watchdogMs }),
    ...(input.runId === undefined ? {} : { runId: input.runId }),
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.artifactsRoot === undefined ? {} : { artifactsRoot: input.artifactsRoot }),
  });

  if (parsed.json) {
    io.write(`${JSON.stringify(outcome, null, 2)}\n`);
  } else if (outcome.artifacts === null) {
    io.writeError(renderCliOutcome(outcome));
  } else {
    io.write(renderCliOutcome(outcome));
  }
  return { exitCode: outcome.exitCode, outcome };
}

/** Bin entry point: real argv, real stdio, exit code as the only signal. */
export async function main(argv: readonly string[]): Promise<number> {
  const result = await runCli({ argv });
  return result.exitCode;
}

export { parseCliArgs, USAGE_TEXT } from "./args.ts";
export { SCENARIO_MODULE_EXTENSIONS, loadScenarioModule, readScenarioContext, type ScenarioContextRead, type ScenarioModuleLoad } from "./load-scenario.ts";
export { simulate, type SimulationRequest } from "./simulation.ts";
