/**
 * `sanitize`: the explicit, offline export of a shareable copy of one **ReportV2**
 * `report.json` (lane C2, pi-workflow-simulator#25 item 2; design #7 section 5;
 * narrowed to V2 by the hard cutover, pi-workflow-simulator#68 item 4).
 *
 * Design #7 section 5 keeps `params.task` and the local run paths in the original
 * report as evidence, forbids guess-based redaction, and requires the shared copy
 * to be produced explicitly with a list of what it dropped. Three consequences:
 *
 * - nothing here runs as part of `run`: the source is read once, never rewritten,
 *   and no network or ticket write exists on this path;
 * - the export is not a report. It drops `reportSchemaVersion` and adds
 *   `sanitized: true`, so `validateReportV2` refuses it;
 * - the removal list is a census: the read-back re-derives the marker set from the
 *   written document and compares it with the written table in both directions,
 *   and refuses an absolute path that survived the policy. Mismatch is exit 4.
 *
 * **The V1 policy is not here any more.** It lives in
 * `scripts/legacy/sanitize-report-v1.mjs` (frozen, offline, outside the package); a
 * ReportV1 input to this subcommand is a named refusal that points at it. That is the
 * whole point of the hard cutover: the product has one export policy for the one
 * report version it produces.
 *
 * `src/cli/sanitize/{files,command,run,v2,types}.ts` hold the implementation; this file
 * is the barrel the CLI and the tests import.
 */

export { LEGACY_REPORT_V1_SCRIPT, REMOVED_FIELDS_FILE, SANITIZED_REPORT_FILE } from "./sanitize/files.ts";

export { SANITIZE_USAGE_TEXT, parseSanitizeArgs } from "./sanitize/command.ts";
export type { ParsedSanitize, SanitizeCommand } from "./sanitize/command.ts";

export { runSanitizeCli, sanitizeMain } from "./sanitize/run.ts";
export type { SanitizeIo, SanitizeResult } from "./sanitize/run.ts";
