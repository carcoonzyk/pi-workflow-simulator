/**
 * CLI argument parsing (lane B2 + lane A4, pi-workflow-simulator#20/#53).
 *
 * Two commands share one grammar:
 *
 * - `run <scenario> | --catalog-id <family>/<name> [--case <name>] [--cwd <dir>] [--json]`
 * - `validate <scenario> | --catalog-id <family>/<name> [--case <name>] [--cwd <dir>] [--json]`
 *
 * Pure: no filesystem, no environment, no defaults from the shell's current
 * directory. `cwd` is nullable on purpose - "not given on the command line" is not
 * "use `.`", because agent discovery and therefore `agentsDigest` would otherwise
 * depend on whoever invoked the CLI.
 *
 * The selector rule is enforced here, before anything is read: exactly one of the
 * positional scenario and `--catalog-id`. Both given, or neither, is a usage error
 * (exit 2) rather than a guess about which one the caller meant.
 */
export const COMMAND_NAMES = ["run", "validate"] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];

export interface SelectorCommand {
  readonly kind: CommandName;
  /** Absolute scenario path, or null when `--catalog-id` selected the file. */
  readonly scenarioPath: string | null;
  readonly catalogId: string | null;
  readonly caseName: string | null;
  readonly cwd: string | null;
  readonly json: boolean;
}

export type RunCommand = SelectorCommand & { readonly kind: "run" };
export type ValidateCommand = SelectorCommand & { readonly kind: "validate" };

export interface HelpCommand {
  readonly kind: "help";
}

export interface UsageProblem {
  readonly kind: "usage-error";
  readonly message: string;
}

export type ParsedCli = RunCommand | ValidateCommand | HelpCommand | UsageProblem;

export const USAGE_TEXT = [
  "usage: pi-workflow-simulator run <absolute .scenario.json|.pack.json> [--cwd <absolute-dir>] [--json]",
  "       pi-workflow-simulator run --catalog-id <family>/<name> [--case <case>] [--cwd <absolute-dir>] [--json]",
  "       pi-workflow-simulator validate <absolute .scenario.json|.pack.json> [--cwd <absolute-dir>] [--json]",
  "       pi-workflow-simulator validate --catalog-id <family>/<name> [--case <case>] [--json]",
  "",
  "  run <scenario>      simulate one scenario and write its report artifacts",
  "  validate            read, strictly validate and statically preflight one scenario;",
  "                      it never simulates, never writes a report and never decides PASS",
  "  --catalog-id <ref>  resolve the file through the published catalog index (discovery only)",
  "  --case <name>       select one case of a *.pack.json",
  "  --cwd <dir>         explicit absolute run cwd (agent discovery); never the shell directory",
  "  --json              print the structured outcome instead of a human summary",
  "",
  "  .scenario.json / .pack.json are the only inputs this build reads; any other suffix",
  "  (.ts/.js/.mjs/.yaml, a bare .json, none) is refused with exit 2 and the named code",
  "  scenario.unsupported-format: there is no default branch and no module fallback.",
  "",
  "exit codes: run 0 expectation matched, 1 not matched, 2 preflight refused, 3 UNSUPPORTED, 4 SIMULATION_ERROR or report failure;",
  "            validate 0 valid, 2 refused (usage or invalid scenario), 4 validator fault",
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

interface SelectorFlags {
  scenarioPath: string | null;
  cwd: string | null;
  catalogId: string | null;
  caseName: string | null;
  json: boolean;
}

function readFlags(command: CommandName, rest: readonly string[]): SelectorFlags | HelpCommand | UsageProblem {
  const flags: SelectorFlags = { scenarioPath: null, cwd: null, catalogId: null, caseName: null, json: false };
  let index = 0;
  while (index < rest.length) {
    const token = rest[index] ?? "";
    if (token === "--help" || token === "-h") return { kind: "help" };
    if (token === "--json") {
      flags.json = true;
      index += 1;
      continue;
    }
    if (token === "--cwd" || token.startsWith("--cwd=")) {
      if (flags.cwd !== null) return usage("--cwd was given twice");
      const read = readValue(rest, index, "--cwd");
      if ("kind" in read) return read;
      flags.cwd = read.value;
      index += read.consumed;
      continue;
    }
    if (token === "--catalog-id" || token.startsWith("--catalog-id=")) {
      if (flags.catalogId !== null) return usage("--catalog-id was given twice");
      const read = readValue(rest, index, "--catalog-id");
      if ("kind" in read) return read;
      flags.catalogId = read.value;
      index += read.consumed;
      continue;
    }
    if (token === "--case" || token.startsWith("--case=")) {
      if (flags.caseName !== null) return usage("--case was given twice");
      const read = readValue(rest, index, "--case");
      if ("kind" in read) return read;
      flags.caseName = read.value;
      index += read.consumed;
      continue;
    }
    if (token.startsWith("-")) return usage(`unknown option "${token}"`);
    if (flags.scenarioPath !== null) {
      return usage(`${command} takes exactly one scenario, got "${token}" as well as "${flags.scenarioPath}"`);
    }
    flags.scenarioPath = token;
    index += 1;
  }

  if (flags.scenarioPath !== null && flags.catalogId !== null) {
    return usage(`${command} takes a scenario path or --catalog-id, not both: the file selection must be unambiguous`);
  }
  if (flags.scenarioPath === null && flags.catalogId === null) {
    return usage(
      `missing scenario path; expected \`${command} <absolute-scenario>\` or \`${command} --catalog-id <family>/<name>\``,
    );
  }
  return flags;
}

export function parseCliArgs(argv: readonly string[]): ParsedCli {
  const [first, ...rest] = argv;
  if (first === undefined) return usage("missing command; expected `run <absolute-scenario>` or `validate <absolute-scenario>`");
  if (first === "--help" || first === "-h" || first === "help") return { kind: "help" };
  if (first !== "run" && first !== "validate") {
    return usage(`unknown command "${first}"; this CLI runs and validates scenarios: \`run\` or \`validate\``);
  }
  const flags = readFlags(first, rest);
  if ("kind" in flags) return flags;
  return { kind: first, ...flags };
}
