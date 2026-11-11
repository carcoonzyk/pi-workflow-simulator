/**
 * The `sanitize` command: read one `report.json`, write the two export files
 * through sibling temporary names, then read both back (pi-workflow-simulator#27
 * split this out of `src/cli/sanitize.ts`).
 *
 * The exit codes are the design #7 section 4 split: 2 is a refusal before anything
 * was written (including a report that claims to be a ReportV2 but is not one), 4 is
 * a write or read-back failure. `verifyWrittenExport` is not
 * decoration - a file that only *looks* written never becomes a success, and an
 * existing export is refused rather than overwritten.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReportV1 } from "../../contracts/report.ts";
import { validateReportV1 } from "../../contracts/report.ts";
import { isRecord } from "../../contracts/primitives.ts";
import type { SimulationExitCode } from "../../report/index.ts";
import { SANITIZE_USAGE_TEXT, parseSanitizeArgs } from "./command.ts";
import { runSanitizeV2Export, validateReportV2ForExport } from "./v2.ts";
import type { SanitizeIo, SanitizeResult } from "./types.ts";
import {
  REMOVED_FIELDS_FILE,
  SANITIZED_REPORT_FILE,
  buildSanitizedReport,
  type SanitizeRemoval,
  type SanitizedReportV1,
} from "./policy.ts";
import { absoluteLeaves, readRemovedFieldRows, renderRemovedFields, validateSanitizedReportV1 } from "./validate.ts";

export type { SanitizeIo, SanitizeResult } from "./types.ts";

/** Exit 2 (refused before writing) versus exit 4 (the write or its read-back failed). */
class SanitizeRefusal extends Error {}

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

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Write through a sibling temporary name: no partial file under the final name. */
function writeThroughTemp(path: string, content: string): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  renameSync(temporary, path);
}

/**
 * The read-back half: a file is a claim until it has been parsed again. Three
 * invariants about the *pair* of files - the document is a sanitized export and not
 * a report, no local path survived, and its markers are exactly the rows on disk
 * (both directions). Any mismatch is a write failure, never a warning.
 */
function verifyWrittenExport(input: {
  readonly reportPath: string;
  readonly fieldsPath: string;
  readonly document: SanitizedReportV1;
  readonly removals: readonly SanitizeRemoval[];
}): void {
  const written: unknown = JSON.parse(readFileSync(input.reportPath, "utf8"));
  if (validateReportV1(written).valid) {
    throw new Error("the export validates as a report; a shared copy must not be evidence");
  }
  const problems = validateSanitizedReportV1(written, input.removals).problems;
  if (problems.length > 0) {
    throw new Error(`the written export does not implement its removal list: ${problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ")}`);
  }
  const survived = absoluteLeaves(written);
  if (survived.length > 0) {
    throw new Error(`the export still carries a local absolute path at ${survived.join(", ")}: the policy did not fire there`);
  }
  const rows = readRemovedFieldRows(readFileSync(input.fieldsPath, "utf8"));
  const expected = input.removals.map((removal) => `${removal.path} ${removal.policy}`);
  const actual = rows.map((row) => `${row.path} ${row.policy}`);
  if (actual.join("|") !== expected.join("|")) {
    throw new Error(`${REMOVED_FIELDS_FILE} lists ${actual.length} rows, the export removed ${expected.length}: ${actual.join(", ")}`);
  }
  for (const path of [input.reportPath, input.fieldsPath]) {
    if (statSync(path).size === 0) throw new Error(`${path} is empty after the read-back`);
  }
}

export async function runSanitizeCli(input: { readonly argv: readonly string[]; readonly io?: SanitizeIo }): Promise<SanitizeResult> {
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
    const message = `the report could not be read: ${messageOf(error)}`;
    io.writeError(`${message}\n`);
    return { exitCode: 2, dir: null, removedFieldCount: 0, message };
  }
  let loaded: unknown;
  try {
    loaded = JSON.parse(source);
  } catch (error) {
    const message = `the report is not JSON: ${messageOf(error)}`;
    io.writeError(`${message}\n`);
    return { exitCode: 2, dir: null, removedFieldCount: 0, message };
  }
  // Version dispatch: only the report's own declared schema version picks a policy.
  // A ReportV2 is exported by the V2 policy (which deletes path-bearing keys instead
  // of leaving a marker); a ReportV1 keeps its original export unchanged.
  const declaredVersion = isRecord(loaded) ? loaded["reportSchemaVersion"] : undefined;
  if (declaredVersion === 2) {
    // Declaration is not proof: the v2 policy only ever sees a report the ReportV2
    // contract accepted, and a forged one is refused by name before any write.
    const checked = validateReportV2ForExport(loaded);
    if (!checked.ok) {
      io.writeError(`${checked.message}\n`);
      return { exitCode: 2, dir: null, removedFieldCount: 0, message: checked.message };
    }
    return runSanitizeV2Export({ reportPath: parsed.reportPath, outDir: parsed.outDir, sourceText: source, report: checked.report, io });
  }
  const validation = validateReportV1(loaded);
  if (!validation.valid) {
    const detail = validation.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
    // A `reportSchemaVersion: 2` document never reaches this branch (it is dispatched
    // above), so everything here is an unversioned or malformed document that the V1
    // validator can describe precisely.
    const message = `${parsed.reportPath} is not a ReportV1 report.json: ${detail}`;
    io.writeError(`${message}\n`);
    return { exitCode: 2, dir: null, removedFieldCount: 0, message };
  }

  const { document, removals } = buildSanitizedReport({ report: loaded as ReportV1, sourceReportSha256: sha256(source) });
  const reportPath = join(parsed.outDir, SANITIZED_REPORT_FILE);
  const fieldsPath = join(parsed.outDir, REMOVED_FIELDS_FILE);
  try {
    for (const path of [reportPath, fieldsPath]) {
      if (existsSync(path)) throw new SanitizeRefusal(`refusing to overwrite ${path}`);
    }
    mkdirSync(parsed.outDir, { recursive: true });
    writeThroughTemp(fieldsPath, renderRemovedFields({ document, removals }));
    writeThroughTemp(reportPath, `${JSON.stringify(document, null, 2)}\n`);
    verifyWrittenExport({ reportPath, fieldsPath, document, removals });
  } catch (error) {
    const message = messageOf(error);
    io.writeError(`${message}\n`);
    const refused = error instanceof SanitizeRefusal;
    return { exitCode: refused ? 2 : 4, dir: null, removedFieldCount: refused ? 0 : removals.length, message };
  }

  io.write(`sanitized: ${reportPath}\nremoved fields: ${fieldsPath} (${removals.length} fields removed)\n`);
  return { exitCode: 0, dir: parsed.outDir, removedFieldCount: removals.length, message: `${removals.length} fields removed` };
}

/** Bin entry for the subcommand; the exit code is the only signal a shell needs. */
export async function sanitizeMain(argv: readonly string[]): Promise<number> {
  const result = await runSanitizeCli({ argv });
  return result.exitCode;
}

