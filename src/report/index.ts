/**
 * Public surface of the report lane (lane B2, pi-workflow-simulator#20).
 *
 * Everything here is a pure data transformation or a file operation over data that
 * was already produced by one run. The simulation itself - preflight, kernel,
 * checks, verdict - is `src/cli/json-simulation.ts`, the single entry both delivery
 * surfaces call, so a report can never be assembled from a second, parallel run.
 *
 * Since the hard cutover (pi-workflow-simulator#68) no production *code path* produces a
 * ReportV1 any more: new runs only ever write ReportV2. The V1 *builders* are gone as of
 * pi-workflow-simulator#95 (wave 9): `buildReportV1`, `renderSummary` and
 * `writeReportArtifacts` had no production caller, so they and their three re-export
 * edges were deleted. What stays is the part that is still load-bearing:
 *
 * - `src/contracts/report.ts` - the frozen V1 contract shape;
 * - `src/report/layout.ts`, `outcome.ts`, `trace-file.ts` - the layout and outcome
 *   vocabulary the JSON entry and the docs ledger use (`trace-file.ts` is read by
 *   `src/report/v2/write.ts`);
 * - `scripts/legacy/sanitize-report-v1.mjs` plus `test/fixtures/legacy-sanitize/` - the
 *   retired evidence stays readable without the product being able to produce it.
 */

export {
  describeOutcome,
  faultCategoryViolation,
  isFailingExitCode,
  refusedOutcome,
  usageOutcome,
  type SimulationExitCode,
  type SimulationOutcome,
} from "./outcome.ts";
