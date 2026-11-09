/**
 * Public surface of the report lane (lane B2, pi-workflow-simulator#20).
 *
 * Everything here is a pure data transformation or a file operation over data that
 * was already produced by one run. The simulation itself - preflight, kernel,
 * checks, verdict - is `src/cli/simulation.ts`, the single entry both delivery
 * surfaces call, so a report can never be assembled from a second, parallel run.
 */
export { ARTIFACT_FILE_NAMES, ARTIFACTS_SUBDIR, artifactsRootFor, newRunId, reportLayout, scenarioIdFor, type ArtifactRole, type ReportLayout } from "./layout.ts";
export {
  SIMULATION_OUTCOME_CATEGORIES,
  categoryForVerdict,
  describeOutcome,
  exitCodeFor,
  tallyChecks,
  usageOutcome,
  type CheckTally,
  type SimulationExitCode,
  type SimulationOutcome,
  type SimulationOutcomeCategory,
} from "./outcome.ts";
export { RUNTIME_IDENTITY, ReportContractError, buildReportV1, reportRuntime, type ReportInput } from "./build.ts";
export { renderSummary, type SummaryInput } from "./summary.ts";
export { TraceFileError, readTraceSequences, renderTraceLines } from "./trace-file.ts";
export { ReportWriteError, verifyWrittenArtifacts, writeReportArtifacts, type ReportWriteStage, type WriteReportInput } from "./write.ts";
