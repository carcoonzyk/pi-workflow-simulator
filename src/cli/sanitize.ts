/**
 * `sanitize`: the explicit, offline export of a shareable copy of one `report.json`
 * (lane C2, pi-workflow-simulator#25 item 2; design #7 section 5).
 *
 * Design #7 section 5 keeps `params.task` and the local run paths in the original
 * report as evidence, forbids guess-based redaction, and requires the shared copy
 * to be produced explicitly with a list of what it dropped. Three consequences:
 *
 * - nothing here runs as part of `run`: the source is read once, never rewritten,
 *   and no network or ticket write exists on this path;
 * - the export is not a report. It drops `reportSchemaVersion` and adds
 *   `sanitized: true`, so `validateReportV1` refuses it;
 * - the removal list is a census: the read-back re-derives the marker set from the
 *   written document and compares it with the written table in both directions,
 *   and refuses an absolute path that survived the policy. Mismatch is exit 4.
 *
 * The policy is small and enumerated: two local-path classes and the one free-text
 * channel the design names (`params.task`). It does not grep for secrets and does
 * not touch `preflight.args` or `calls[].result`; `removed-fields.md` says so,
 * because a sanitizer that guesses hands out a false sense of safety.
 *
 * Size only (pi-workflow-simulator#27): this file is a barrel now. The policy, the
 * read-back, the parser and the command live in `./sanitize/`, and this header plus
 * the export list below are the whole contract that moved - no export was added,
 * renamed or dropped, and no byte of output changed.
 */

export {
  FREE_TEXT_PARAM_KEYS,
  REMOVED_FIELDS_FILE,
  SANITIZED_REPORT_FILE,
  SANITIZED_REPORT_VERSION,
  SANITIZE_POLICIES,
  buildSanitizedReport,
} from "./sanitize/policy.ts";
export type {
  SanitizeBuild,
  SanitizeBuildInput,
  SanitizePolicy,
  SanitizeRemoval,
  SanitizedReportV1,
} from "./sanitize/policy.ts";

export { renderRemovedFields, validateSanitizedReportV1 } from "./sanitize/validate.ts";

export { SANITIZE_USAGE_TEXT, parseSanitizeArgs } from "./sanitize/command.ts";
export type { ParsedSanitize, SanitizeCommand } from "./sanitize/command.ts";

export { runSanitizeCli, sanitizeMain } from "./sanitize/run.ts";
export type { SanitizeIo, SanitizeResult } from "./sanitize/run.ts";
