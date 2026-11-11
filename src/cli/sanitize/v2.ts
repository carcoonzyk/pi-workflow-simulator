/**
 * The ReportV2 half of `sanitize` (lane A4, ticket #53).
 *
 * Version dispatch lives in `run.ts`: a report whose `reportSchemaVersion` is 2 is
 * exported through this module, a ReportV1 keeps its original export byte for byte.
 * Nothing is guessed from the shape - only the declared schema version picks a
 * policy, so an unversioned document is refused instead of being treated as either.
 *
 * The V2 export writes the same two file names as the V1 export and then reads both
 * back: the document must validate against its removal census, and neither an
 * absolute path nor a ReportV2 may survive.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderRemovedFieldsV2, validateSanitizedReportV2 } from "../../report/v2/sanitize-verify.ts";
import { sanitizeReportV2, type SanitizedReportV2 } from "../../report/v2/sanitize.ts";
import type { ReportV2 } from "../../report/v2/types.ts";
import { validateReportV2 } from "../../report/v2/validate.ts";
import { REMOVED_FIELDS_FILE, SANITIZED_REPORT_FILE } from "./policy.ts";
import type { SanitizeIo, SanitizeResult } from "./types.ts";

/**
 * The stable name of the refusal a report that only *claims* to be a ReportV2 gets
 * (ticket #53, A5 N1). A publication path must say why it refused in a vocabulary a
 * caller can match on, not in a sentence that changes with the next wording fix.
 */
export const SANITIZE_INVALID_REPORT_V2_CODE = "invalid-report-v2";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type ReportV2ExportCheck =
  | { readonly ok: true; readonly report: ReportV2 }
  | { readonly ok: false; readonly message: string };

/**
 * The export precondition (ticket #53, A5 N1): a document that merely *declares*
 * `reportSchemaVersion: 2` is not a ReportV2 until it passes the ReportV2 contract.
 * The dispatch used to hand `loaded as ReportV2` to the policy, which published a
 * forged verdict as a sanitized artifact; an export is a publication path, so it
 * fails closed with a stable name instead.
 */
export function validateReportV2ForExport(value: unknown): ReportV2ExportCheck {
  const validation = validateReportV2(value);
  if (!validation.valid) {
    const detail = validation.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
    return { ok: false, message: `${SANITIZE_INVALID_REPORT_V2_CODE}: the report declares reportSchemaVersion 2 but is not a valid ReportV2, so it cannot be exported: ${detail}` };
  }
  // SAFETY: the contract validator just accepted this value as a ReportV2; this cast
  // is the narrow boundary between unknown JSON and the typed document.
  return { ok: true, report: value as ReportV2 };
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
 * The read-back: the written copy is a sanitized export of *this* removal list, it
 * is not a report, and it carries no local path. Any mismatch is a write failure
 * (exit 4), never a warning.
 */
function verifyWrittenExport(input: { readonly reportPath: string; readonly fieldsPath: string; readonly document: SanitizedReportV2; readonly removals: ReturnType<typeof sanitizeReportV2>["removals"] }): void {
  const written: unknown = JSON.parse(readFileSync(input.reportPath, "utf8"));
  if (validateReportV2(written).valid) throw new Error("the export validates as a ReportV2; a shared copy must not be evidence");
  const problems = validateSanitizedReportV2(written, input.removals).problems;
  if (problems.length > 0) {
    throw new Error(`the written export does not implement its removal list: ${problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ")}`);
  }
  const rows = readFileSync(input.fieldsPath, "utf8");
  if (!rows.startsWith("# Removed fields")) throw new Error(`${REMOVED_FIELDS_FILE} does not start with its heading`);
  for (const path of [input.reportPath, input.fieldsPath]) {
    if (statSync(path).size === 0) throw new Error(`${path} is empty after the read-back`);
  }
}

export function runSanitizeV2Export(input: { readonly reportPath: string; readonly outDir: string; readonly sourceText: string; readonly report: ReportV2; readonly io: SanitizeIo }): SanitizeResult {
  const { document, removals } = sanitizeReportV2(input.report, sha256(input.sourceText));
  const reportPath = join(input.outDir, SANITIZED_REPORT_FILE);
  const fieldsPath = join(input.outDir, REMOVED_FIELDS_FILE);
  let refused = false;
  try {
    for (const path of [reportPath, fieldsPath]) {
      if (existsSync(path)) {
        refused = true;
        throw new Error(`refusing to overwrite ${path}`);
      }
    }
    mkdirSync(input.outDir, { recursive: true });
    writeThroughTemp(fieldsPath, renderRemovedFieldsV2({ document, removals }));
    writeThroughTemp(reportPath, `${JSON.stringify(document, null, 2)}\n`);
    verifyWrittenExport({ reportPath, fieldsPath, document, removals });
  } catch (error) {
    const message = messageOf(error);
    input.io.writeError(`${message}\n`);
    return { exitCode: refused ? 2 : 4, dir: null, removedFieldCount: refused ? 0 : removals.length, message };
  }
  input.io.write(`sanitized (ReportV2): ${reportPath}\nremoved fields: ${fieldsPath} (${removals.length} fields deleted)\n`);
  return { exitCode: 0, dir: input.outDir, removedFieldCount: removals.length, message: `${removals.length} fields deleted` };
}
