/**
 * Argument parsing for the `sanitize` subcommand, kept pure: no filesystem, no
 * environment and no default output directory (pi-workflow-simulator#27 split this
 * out of `src/cli/sanitize.ts`). A relative path is refused for the same reason
 * `run` refuses one: the export must not depend on whichever directory the caller
 * happened to be in.
 */
import { isAbsolute } from "node:path";

export const SANITIZE_USAGE_TEXT = [
  "usage: pi-workflow-simulator sanitize <absolute-report.json> --out <absolute-dir>",
  "",
  "  sanitize <report.json>  export a shareable copy plus removed-fields.md of one ReportV2 report;",
  "                          it never runs a scenario, and it refuses a ReportV1 by name",
  "  --out <dir>             absolute output directory; existing files are refused, never overwritten",
  "",
  "  A ReportV1 report is exported by the frozen tool:",
  "    node scripts/legacy/sanitize-report-v1.mjs <absolute-report.json> --out <absolute-dir>",
  "",
  "exit codes: 0 export written and read back, 2 refused before writing, 4 write or read-back failure",
].join("\n");

export interface SanitizeCommand {
  readonly kind: "sanitize";
  readonly reportPath: string;
  readonly outDir: string;
}

export type ParsedSanitize = SanitizeCommand | { readonly kind: "help" } | { readonly kind: "usage-error"; readonly message: string };

/** Pure: no filesystem, no environment, no default output directory. */
export function parseSanitizeArgs(argv: readonly string[]): ParsedSanitize {
  let reportPath: string | null = null;
  let outDir: string | null = null;
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (token === "--help" || token === "-h") return { kind: "help" };
    if (token === "--out" || token.startsWith("--out=")) {
      if (outDir !== null) return { kind: "usage-error", message: "--out was given twice" };
      const inline = token.startsWith("--out=") ? token.slice("--out=".length) : null;
      if (inline === "") return { kind: "usage-error", message: "--out needs a value" };
      const value = inline ?? argv[index + 1];
      if (value === undefined || value.startsWith("--")) return { kind: "usage-error", message: "--out needs a value" };
      outDir = value;
      index += inline === null ? 2 : 1;
      continue;
    }
    if (token.startsWith("-")) return { kind: "usage-error", message: `unknown option "${token}"` };
    if (reportPath !== null) {
      return { kind: "usage-error", message: `sanitize takes exactly one report, got "${token}" as well as "${reportPath}"` };
    }
    reportPath = token;
    index += 1;
  }
  if (reportPath === null) return { kind: "usage-error", message: "missing report path; expected `sanitize <absolute-report.json> --out <absolute-dir>`" };
  if (outDir === null) return { kind: "usage-error", message: "missing --out; the export needs an explicit output directory" };
  // Same rule as `run`: a relative path would make the export depend on the shell cwd.
  if (!isAbsolute(reportPath)) return { kind: "usage-error", message: `sanitize needs an absolute report path, got "${reportPath}"` };
  if (!isAbsolute(outDir)) return { kind: "usage-error", message: `sanitize needs an absolute output directory, got "${outDir}"` };
  return { kind: "sanitize", reportPath, outDir };
}
