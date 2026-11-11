/**
 * Public surface of the read-only duplicate analysis (ticket #62).
 *
 * Kernel-free on purpose: the analysis reads bytes and digests them, and must stay
 * callable without a simulation kernel (and strictly compilable).
 */
export type {
  AnalyzeScenarioTreeInput,
} from "./analyze.ts";
export { analyzeScenarioTree } from "./analyze.ts";
export {
  DEDUPE_REPORT_VERSION,
  type DedupeAnalysis,
  type DedupeCase,
  type DedupeDocumentKind,
  type DedupeFinding,
  type DedupeFindingKind,
  type DedupeGroup,
  type DedupeMechanismSignature,
  type DedupeRefusal,
  type DedupeReport,
  type DedupeReportVersion,
  type DedupeScanSummary,
  type ExactDuplicateFinding,
  type MechanismCandidateFinding,
  type ReferenceConflictFinding,
} from "./types.ts";
