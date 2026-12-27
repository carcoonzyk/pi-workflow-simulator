/**
 * The `pi-workflow-simulator` CLI (lane B2 + lane A4, pi-workflow-simulator#20/#53).
 *
 * The command is an adapter: parse, call the single pipeline for that input, print,
 * return an exit code from design #7 section 4. It owns no simulation logic and no
 * report logic, so the Codemode tools cannot drift away from it - both call the same
 * functions.
 *
 * Which pipeline a `run` uses is decided by the file extension, and by nothing else
 * (delivery contract #45 section 4; hard cutover pi-workflow-simulator#68 item 2):
 *
 * - `.scenario.json` / `.pack.json`, or an explicit `--catalog-id`: `simulateJson`
 *   (A1 byte snapshot + A3 compile + ReportV2) - the only pipeline there is;
 * - anything else is refused by name (`scenario.unsupported-format`, exit 2) with the
 *   suffix it actually had. There is no third branch: the retired module loader is
 *   gone, so a `.ts`/`.js`/`.mjs` input cannot be read by any code path.
 *
 * The cwd rule is unchanged. It is never taken from `process.cwd()`: `--cwd` is
 * passed through as given, and when it is absent the scenario's own `context.cwd` is
 * used. If neither exists the preflight refuses (exit 2), because agent discovery
 * and therefore `agentsDigest` would otherwise depend on whichever directory the
 * caller happened to be in.
 */
import type { SimulationExitCode } from "../report/index.ts";
import { describeOutcome, refusedOutcome, usageOutcome, type SimulationOutcome } from "../report/index.ts";
import { USAGE_TEXT, parseCliArgs } from "./args.ts";
import { simulateJson, type JsonSimulationRequest } from "./json-simulation.ts";
import { sanitizeMain } from "./sanitize.ts";
import { sourceKindOf, unsupportedFormatIssue } from "./source-kind.ts";
import { validateMain } from "./validate.ts";

interface CliIo {
  readonly write: (text: string) => void;
  readonly writeError: (text: string) => void;
}

/**
 * The injectable/observable seams of one run (pi-workflow-simulator#95, CLI wave).
 *
 * The bin passes none of them, so production reads the real environment, the real
 * home directory, the caller's package root, the real clock and the real stdio. A
 * harness passes them so a test can be hermetic and reproducible. `io` is the text
 * channel (`--json` writes the machine copy there too); `onResult` is the same
 * structured result delivered to an in-process caller, which is the piece a shell
 * gets as its exit code and a harness needs as an object.
 *
 * Kept module-local on purpose: it is a seam on the published entry, not a second
 * export surface of its own.
 */
interface RunSeams extends Omit<JsonSimulationRequest, "scenarioPath" | "packageRoot"> {
  readonly io?: CliIo;
  /** Test seam: the package root a `--catalog-id` is resolved against. */
  readonly packageRoot?: string;
  /** The structured result, for a caller that is not the process. */
  readonly onResult?: (result: CliResult) => void;
}

interface RunCliInput extends RunSeams {
  readonly argv: readonly string[];
}

interface CliResult {
  readonly exitCode: SimulationExitCode;
  /**
   * Null only for `--help`, which is not an outcome, and for a command this adapter
   * does not own (`validate` has a ValidationOutcome instead).
   */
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
function renderCliOutcome(outcome: SimulationOutcome): string {
  const lines = [`outcome: ${outcome.outcomeCategory} (exit ${outcome.exitCode})`];
  if (outcome.verdict !== null) lines.push(`verdict: ${outcome.verdict}`);
  if (outcome.expectationMatched !== null) lines.push(`expectation matched: ${outcome.expectationMatched}`);
  if (outcome.scenarioIdentity !== null) {
    const identity = outcome.scenarioIdentity;
    lines.push(`scenario: ${identity.reference} (sourceKind ${identity.sourceKind}, contract v${identity.contractVersion}, sha256 ${identity.sha256})`);
  }
  if (outcome.failedChecks.length > 0) lines.push(`failed checks: ${outcome.failedChecks.join(", ")}`);
  if (outcome.faultCodes.length > 0) lines.push(`runner faults: ${outcome.faultCodes.join(", ")}`);
  for (const issue of outcome.issues) {
    const where = issue.line === undefined ? issue.pointer : `${issue.pointer} at ${issue.line}:${issue.column ?? 0}`;
    lines.push(`issue: ${issue.code} ${where}: ${issue.message}`);
  }
  lines.push(`checks: ${outcome.checks.passed} passed, ${outcome.checks.failed} failed, ${outcome.checks.error} error; launches: ${outcome.calls}`);
  lines.push(describeOutcome(outcome));
  if (outcome.artifacts !== null) {
    lines.push(`report: ${outcome.artifacts.reportPath}`);
    lines.push(`trace: ${outcome.artifacts.tracePath}`);
    lines.push(`summary: ${outcome.artifacts.summaryPath}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * A usage error is exit 2 with a *structured* outcome (design #7 section 4), not a
 * prose-only refusal: `usage-error` is a category a caller can receive from
 * `runCli` and from `--json`, instead of an enum member nothing ever produced.
 *
 * `--json` is read literally from argv because the parse is exactly what failed:
 * the flag cannot be trusted from a partially parsed command, and a caller that
 * asked for machine output must not have to parse the usage text to learn the
 * category.
 */
function usageResult(problem: { readonly message: string }, json: boolean, io: CliIo): CliResult {
  const outcome = usageOutcome(problem.message);
  if (json) io.write(`${JSON.stringify(outcome, null, 2)}\n`);
  // The reason reaches stderr in both modes: machine output on stdout is not an
  // excuse for leaving a human without the one line that says what was wrong.
  io.writeError(json ? `${problem.message}\n` : `${problem.message}\n\n${USAGE_TEXT}\n`);
  return { exitCode: outcome.exitCode, outcome };
}

async function runCli(input: RunCliInput): Promise<CliResult> {
  const io = input.io ?? STDIO;
  const parsed = parseCliArgs(input.argv);
  if (parsed.kind === "help") {
    io.write(`${USAGE_TEXT}\n`);
    return { exitCode: 0, outcome: null };
  }
  if (parsed.kind === "usage-error") return usageResult(parsed, input.argv.includes("--json"), io);
  if (parsed.kind === "validate") {
    // `validate` deliberately has no SimulationOutcome: it never simulates. The
    // command is reachable through `main`, which routes it to `validateMain`.
    return usageResult({ message: "the validate command does not simulate; run it as a top-level command" }, parsed.json, io);
  }

  const kind = parsed.scenarioPath === null ? "json" : sourceKindOf(parsed.scenarioPath);
  if (kind === "unsupported" && parsed.scenarioPath !== null) {
    // The refusal happens before anything is read: no cwd resolution, no agent
    // discovery, no artifact directory - the input is not a scenario at all.
    const issue = unsupportedFormatIssue(parsed.scenarioPath);
    const outcome = refusedOutcome([issue], issue.message);
    // Same rule as a usage error: `--json` puts the machine copy on stdout and still
    // gives a human the one line that says what was refused, so a shell never has to
    // parse the payload to learn why.
    if (parsed.json) {
      io.write(`${JSON.stringify(outcome, null, 2)}\n`);
      io.writeError(`${outcome.message}\n`);
    } else {
      io.writeError(renderCliOutcome(outcome));
    }
    return { exitCode: outcome.exitCode, outcome };
  }
  const shared = {
    ...(parsed.cwd === null ? {} : { cwd: parsed.cwd }),
    ...(input.env === undefined ? {} : { env: input.env }),
    ...(input.homeDir === undefined ? {} : { homeDir: input.homeDir }),
    ...(input.watchdogMs === undefined ? {} : { watchdogMs: input.watchdogMs }),
    ...(input.runId === undefined ? {} : { runId: input.runId }),
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.artifactsRoot === undefined ? {} : { artifactsRoot: input.artifactsRoot }),
  };
  const outcome = await simulateJson({
    ...shared,
    ...(parsed.scenarioPath === null ? {} : { scenarioPath: parsed.scenarioPath }),
    ...(parsed.catalogId === null ? {} : { catalogId: parsed.catalogId }),
    ...(parsed.caseName === null ? {} : { caseName: parsed.caseName }),
    ...(input.packageRoot === undefined ? {} : { packageRoot: input.packageRoot }),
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

/**
 * Bin entry point: real argv, real stdio, exit code as the only signal.
 *
 * `seams` is empty for the bin and `onResult` is how an in-process harness receives
 * the structured outcome `--json` would have printed (pi-workflow-simulator#95).
 */
export async function main(argv: readonly string[], seams: RunSeams = {}): Promise<number> {
  // `sanitize` exports an existing report instead of simulating one and `validate`
  // answers a different question, so neither reaches `runCli`: the run contract (one
  // outcome, the 0-4 table) stays intact while both subcommands stay reachable from
  // the same binary.
  // `sanitize` has its own parser that starts after the subcommand name; `validate`
  // shares `parseCliArgs` with `run`, so it must receive the full argv including the
  // command token - slicing it there would make the scenario path the "command".
  if (argv[0] === "sanitize") return sanitizeMain(argv.slice(1));
  if (argv[0] === "validate") return validateMain(argv);
  const { onResult, ...input } = seams;
  const result = await runCli({ ...input, argv });
  onResult?.(result);
  return result.exitCode;
}
