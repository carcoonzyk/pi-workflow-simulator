/**
 * CLI argument parsing (lane B2, pi-workflow-simulator#20 item 2).
 *
 * ```bash
 * pi-workflow-simulator run /absolute/path/to/scenario.ts --cwd /absolute/project
 * ```
 *
 * Pure: no filesystem, no environment, no defaults from the shell's current
 * directory. `cwd` is nullable on purpose - "not given on the command line" is not
 * "use `.`", because design #7 section 2 forbids the implicit fallback. The caller
 * may still fall back to the scenario's own `context.cwd`; anything else is a
 * named preflight refusal (exit 2).
 */

export interface RunCommand {
  readonly kind: "run";
  readonly scenarioPath: string;
  readonly cwd: string | null;
  readonly json: boolean;
}

export interface HelpCommand {
  readonly kind: "help";
}

export interface UsageProblem {
  readonly kind: "usage-error";
  readonly message: string;
}

export type ParsedCli = RunCommand | HelpCommand | UsageProblem;

export const USAGE_TEXT = [
  "usage: pi-workflow-simulator run <absolute-scenario.ts> [--cwd <absolute-dir>] [--json]",
  "",
  "  run <scenario.ts>   simulate one scenario module and write its report artifacts",
  "  --cwd <dir>         explicit absolute run cwd (agent discovery); never the shell directory",
  "  --json              print the structured outcome instead of a human summary",
  "",
  "exit codes: 0 expectation matched, 1 not matched, 2 preflight refused, 3 UNSUPPORTED, 4 SIMULATION_ERROR or report failure",
  "",
  "other command: sanitize <absolute-report.json> --out <absolute-dir>  (shareable export; exit codes 0 written, 2 refused, 4 write failure)",
].join("\n");

function usage(message: string): UsageProblem {
  return { kind: "usage-error", message };
}

/** Reads `--flag value` or `--flag=value`; returns the consumed count. */
function readValue(argv: readonly string[], index: number, flag: string): { readonly value: string | null; readonly consumed: number } | UsageProblem {
  const token = argv[index] ?? "";
  const inline = token.startsWith(`${flag}=`) ? token.slice(flag.length + 1) : null;
  if (inline !== null) return inline === "" ? usage(`${flag} needs a value`) : { value: inline, consumed: 1 };
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) return usage(`${flag} needs a value`);
  return { value: next, consumed: 2 };
}

export function parseCliArgs(argv: readonly string[]): ParsedCli {
  const [first, ...rest] = argv;
  if (first === undefined) return usage("missing command; expected `run <absolute-scenario.ts>`");
  if (first === "--help" || first === "-h" || first === "help") return { kind: "help" };
  if (first !== "run") return usage(`unknown command "${first}"; this CLI only simulates: \`run <absolute-scenario.ts>\``);

  let scenarioPath: string | null = null;
  let cwd: string | null = null;
  let json = false;

  let index = 0;
  while (index < rest.length) {
    const token = rest[index] ?? "";
    if (token === "--help" || token === "-h") return { kind: "help" };
    if (token === "--json") {
      json = true;
      index += 1;
      continue;
    }
    if (token === "--cwd" || token.startsWith("--cwd=")) {
      if (cwd !== null) return usage("--cwd was given twice");
      const read = readValue(rest, index, "--cwd");
      if ("kind" in read) return read;
      cwd = read.value;
      index += read.consumed;
      continue;
    }
    if (token.startsWith("-")) return usage(`unknown option "${token}"`);
    if (scenarioPath !== null) return usage(`the run command takes exactly one scenario, got "${token}" as well as "${scenarioPath}"`);
    scenarioPath = token;
    index += 1;
  }

  if (scenarioPath === null) return usage("missing scenario path; expected `run <absolute-scenario.ts>`");
  return { kind: "run", scenarioPath, cwd, json };
}
