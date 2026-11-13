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
  type DedupeAnalysis,
  type DedupeCase,
  type DedupeFinding,
  type DedupeFindingKind,
  type DedupeReport,
  type DedupeReportVersion,
  type DedupeScanSummary,
} from "./types.ts";
