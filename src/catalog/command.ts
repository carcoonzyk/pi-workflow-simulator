/**
 * The `catalog:index` / `catalog:check` commands (lane B4, ticket #59).
 *
 * These are **repository-authoring** commands, not simulation entry points: the
 * simulation pipeline still never reads the shell's directory (run/validate take
 * `--cwd` or the scenario's own `context.cwd`). Here the package root *is* the input:
 * it defaults to the caller's package root and `--root` overrides it, which is what
 * lets a promotion worktree (#40 section 4) be verified before it is merged.
 *
 * Exit codes are the whole contract: 0 wrote or verified, 1 refused with named
 * issues on stderr, 2 the call itself was wrong. A refusal is never a stack trace
 * and never a bare "verify failed" - every line names an issue code.
 */
import type { ValidationIssue } from "../scenario/json/issues.ts";
import { verifyCatalogIndex } from "./integrity.ts";
import { writeCatalogIndex } from "./write.ts";

export const CATALOG_INDEX_USAGE = [
  "usage: catalog:index build  [--root <package-root>]   write scenarios/catalog/catalog.index.json from the real bytes",
  "       catalog:check     [--root <package-root>]   verify the committed index against the bytes it describes",
  "",
  "exit codes: 0 index written/verified, 1 refused (named issues on stderr), 2 usage error",
].join("\n");

export interface CatalogIndexCommandOptions {
  /** Package/repository root used when `--root` is not given. */
  readonly packageRoot: string;
}

export interface CatalogIndexCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

type Subcommand = "build" | "verify";

interface ParsedCommand {
  readonly subcommand: Subcommand;
  readonly root: string | null;
}

type ParseResult = { readonly ok: true; readonly value: ParsedCommand } | { readonly ok: false; readonly message: string };

function isSubcommand(value: string): value is Subcommand {
  return value === "build" || value === "verify";
}

function parseCommand(argv: readonly string[]): ParseResult {
  const [first, ...rest] = argv;
  if (first === undefined) return { ok: false, message: "missing subcommand; expected `build` or `verify`" };
  if (!isSubcommand(first)) return { ok: false, message: "unknown subcommand " + JSON.stringify(first) + "; expected build or verify" };
  let root: string | null = null;
  let index = 0;
  while (index < rest.length) {
    const token = rest[index] ?? "";
    if (token === "--root" || token.startsWith("--root=")) {
      if (root !== null) return { ok: false, message: "--root was given twice" };
      const inline = token.startsWith("--root=") ? token.slice("--root=".length) : null;
      if (inline !== null) {
        if (inline === "") return { ok: false, message: "--root needs a value" };
        root = inline;
        index += 1;
        continue;
      }
      const next = rest[index + 1];
      if (next === undefined || next.startsWith("--")) return { ok: false, message: "--root needs a value" };
      root = next;
      index += 2;
      continue;
    }
    return { ok: false, message: "unknown option " + JSON.stringify(token) };
  }
  return { ok: true, value: { subcommand: first, root } };
}

function plural(count: number, one: string, many: string): string {
  return count + " " + (count === 1 ? one : many);
}

/** One line per issue, so a terminal and a log file both stay readable. */
function renderCatalogRefusal(issues: readonly ValidationIssue[]): string {
  const lines = ["catalog index refused: " + plural(issues.length, "issue", "issues")];
  for (const issue of issues) lines.push("- " + issue.code + " " + issue.pointer + ": " + issue.message);
  return lines.join("\n") + "\n";
}

export function runCatalogIndexCommand(argv: readonly string[], options: CatalogIndexCommandOptions): CatalogIndexCommandResult {
  if (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
    return { exitCode: 0, stdout: CATALOG_INDEX_USAGE + "\n", stderr: "" };
  }
  const parsed = parseCommand(argv);
  if (!parsed.ok) return { exitCode: 2, stdout: "", stderr: parsed.message + "\n\n" + CATALOG_INDEX_USAGE + "\n" };
  const packageRoot = parsed.value.root ?? options.packageRoot;

  if (parsed.value.subcommand === "build") {
    const written = writeCatalogIndex({ packageRoot });
    if (!written.ok) return { exitCode: 1, stdout: "", stderr: renderCatalogRefusal(written.issues) };
    return { exitCode: 0, stdout: "catalog index written: " + written.indexPath + " (" + plural(written.rows, "row", "rows") + ")\n", stderr: "" };
  }

  const verified = verifyCatalogIndex({ packageRoot });
  if (!verified.ok) return { exitCode: 1, stdout: "", stderr: renderCatalogRefusal(verified.issues) };
  return {
    exitCode: 0,
    stdout:
      "catalog index verified: " +
      verified.indexPath +
      " (" +
      plural(verified.rows, "row", "rows") +
      " over " +
      plural(verified.documents, "document", "documents") +
      ")\n",
    stderr: "",
  };
}

/**
 * The shell entry point: print, then set the exit code. Kept apart from
 * {@link runCatalogIndexCommand} so the command itself stays a pure value a test can
 * inspect, and so `src/**` still holds no other process-wide side effect.
 */
export function catalogIndexScript(argv: readonly string[], options: CatalogIndexCommandOptions): void {
  const result = runCatalogIndexCommand(argv, options);
  if (result.stdout !== "") process.stdout.write(result.stdout);
  if (result.stderr !== "") process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
