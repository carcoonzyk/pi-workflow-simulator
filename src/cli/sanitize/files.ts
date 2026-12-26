/**
 * The file names and the retired-tool pointer the `sanitize` subcommand shares with
 * its V2 policy and with the freeze fixture (pi-workflow-simulator#68).
 *
 * Two names are constants rather than literals in three places: the export directory
 * is a contract a reader opens by name, and the read-back compares the *written* table
 * with the rows it claims, so a typo has to be impossible rather than merely unlikely.
 */
export const SANITIZED_REPORT_FILE = "report.sanitized.json";
export const REMOVED_FIELDS_FILE = "removed-fields.md";

/**
 * Repository-relative path of the frozen ReportV1 sanitizer.
 *
 * The product no longer exports ReportV1 (hard cutover, #44 Resolution section 4), but
 * old evidence directories still exist, so a caller who reaches this subcommand with a
 * V1 report is told exactly where the tool went instead of getting a silent no-op.
 */
export const LEGACY_REPORT_V1_SCRIPT = "scripts/legacy/sanitize-report-v1.mjs";
