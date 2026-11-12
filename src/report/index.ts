/**
 * Public surface of the report lane (lane B2, pi-workflow-simulator#20).
 *
 * Everything here is a pure data transformation or a file operation over data that
 * was already produced by one run. The simulation itself - preflight, kernel,
 * checks, verdict - is `src/cli/json-simulation.ts`, the single entry both delivery
 * surfaces call, so a report can never be assembled from a second, parallel run.
 *
 * Since the hard cutover (pi-workflow-simulator#68) no production module imports the
 * ReportV1 builders (`build.ts`, `summary.ts`, `trace-file.ts`, `write.ts`) any more:
 * they remain the frozen V1 *contract* that
 * `test/guards/v1-report-retirement.test.ts` pins, and
 * `test/fixtures/legacy-sanitize/` plus `scripts/legacy/sanitize-report-v1.mjs` keep
 * the old evidence readable. New runs only ever produce ReportV2.
 */
export { ARTIFACT_FILE_NAMES, ARTIFACTS_SUBDIR, artifactsRootFor, newRunId, reportLayout, scenarioIdFor, type ArtifactRole, type ReportLayout } from "./layout.ts";
export {
  SIMULATION_OUTCOME_CATEGORIES,
  categoryForVerdict,
  describeOutcome,
  exitCodeFor,
  refusedOutcome,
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
