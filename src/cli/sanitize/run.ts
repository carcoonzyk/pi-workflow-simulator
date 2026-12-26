/**
 * The `sanitize` command, ReportV2 only (pi-workflow-simulator#68 item 4).
 *
 * Design #7 section 5 keeps `params.task` and the local run paths in the original
 * report as evidence, forbids guess-based redaction, and requires the shared copy to be
 * produced explicitly with a list of what it dropped. Since the hard cutover that
 * policy exists **once**, for the one report version the product still produces.
 *
 * The ReportV1 half did not disappear - it moved out of the package, to
 * `scripts/legacy/sanitize-report-v1.mjs` (#44 Resolution section 4: "不被 pi 加载、不参与
 * 新模拟、不进入发布包、不与 ReportV2 共用运行时代码"). A V1 input here is therefore a
 * **named** refusal that says where the tool is, not a fallback branch: keeping the V1
 * policy reachable from the product was the thing the hard cutover forbade, and a
 * "temporarily still supported" branch would be exactly the legacy switch it forbids.
 *
 * Exit codes are unchanged: 2 refused before anything was written, 4 a write or
 * read-back failure.
 */
import { readFileSync } from "node:fs";
import { isRecord } from "../../contracts/primitives.ts";
import type { SimulationExitCode } from "../../report/index.ts";
import { SANITIZE_USAGE_TEXT, parseSanitizeArgs } from "./command.ts";
import { LEGACY_REPORT_V1_SCRIPT } from "./files.ts";
import { runSanitizeV2Export, validateReportV2ForExport } from "./v2.ts";
import type { SanitizeIo, SanitizeResult } from "./types.ts";

const STDIO: SanitizeIo = {
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    process.stderr.write(text);
  },
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Every refusal before a write: exit 2, nothing created, the reason on stderr. */
function refuse(io: SanitizeIo, message: string): SanitizeResult {
  io.writeError(`${message}\n`);
  return { exitCode: 2, dir: null, removedFieldCount: 0, message };
}

/**
 * The injectable/observable seams of one `sanitize` call (pi-workflow-simulator#95).
 *
 * `io` is the text channel and `onResult` is the structured result, for the same
 * reason the run command has them: the bin passes nothing, a harness passes both.
 * Module-local on purpose - a seam on the entry, not a second export surface.
 */
interface SanitizeSeams {
  readonly io?: SanitizeIo;
  readonly onResult?: (result: SanitizeResult) => void;
}

async function runSanitizeCli(input: { readonly argv: readonly string[]; readonly io?: SanitizeIo }): Promise<SanitizeResult> {
  const io = input.io ?? STDIO;
  const parsed = parseSanitizeArgs(input.argv);
  if (parsed.kind === "help") {
    io.write(`${SANITIZE_USAGE_TEXT}\n`);
    return { exitCode: 0, dir: null, removedFieldCount: 0, message: "help" };
  }
  if (parsed.kind === "usage-error") {
    io.writeError(`${parsed.message}\n\n${SANITIZE_USAGE_TEXT}\n`);
    return { exitCode: 2, dir: null, removedFieldCount: 0, message: parsed.message };
  }

  let source: string;
  try {
    source = readFileSync(parsed.reportPath, "utf8");
  } catch (error) {
    return refuse(io, `the report could not be read: ${messageOf(error)}`);
  }
  let loaded: unknown;
  try {
    loaded = JSON.parse(source);
  } catch (error) {
    return refuse(io, `the report is not JSON: ${messageOf(error)}`);
  }

  // Version dispatch: the report's own declared schema version is the only input to it.
  const declaredVersion = isRecord(loaded) ? loaded["reportSchemaVersion"] : undefined;
  if (declaredVersion === 1) {
    return refuse(
      io,
      `${parsed.reportPath} is a ReportV1 report.json, and this build only exports ReportV2: the legacy export moved out of the product (pi-workflow-simulator#68). Run 'node ${LEGACY_REPORT_V1_SCRIPT} <absolute-report.json> --out <absolute-dir>' instead.`,
    );
  }
  if (declaredVersion !== 2) {
    return refuse(
      io,
      `${parsed.reportPath} is not a ReportV2 report.json: reportSchemaVersion must be 2, got ${JSON.stringify(declaredVersion)}; an unversioned document is never guessed at`,
    );
  }
  // Declaration is not proof: the v2 policy only ever sees a report the ReportV2
  // contract accepted, and a forged one is refused by name before any write.
  const checked = validateReportV2ForExport(loaded);
  if (!checked.ok) return refuse(io, checked.message);
  return runSanitizeV2Export({ reportPath: parsed.reportPath, outDir: parsed.outDir, sourceText: source, report: checked.report, io });
}

/** Bin entry for the subcommand; the exit code is the only signal a shell needs. */
export async function sanitizeMain(argv: readonly string[], seams: SanitizeSeams = {}): Promise<SimulationExitCode> {
  const result = await runSanitizeCli({ argv, ...(seams.io === undefined ? {} : { io: seams.io }) });
  seams.onResult?.(result);
  return result.exitCode;
}
