/**
 * Public surface of the report lane (lane B2, pi-workflow-simulator#20).
 *
 * Everything here is a pure data transformation or a file operation over data that
 * was already produced by one run. The simulation itself - preflight, kernel,
 * checks, verdict - is `src/cli/json-simulation.ts`, the single entry both delivery
 * surfaces call, so a report can never be assembled from a second, parallel run.
 *
 * Since the hard cutover (pi-workflow-simulator#68) no production *code path* produces a
 * ReportV1 any more: new runs only ever write ReportV2. The V1 builders (`build.ts`,
 * `summary.ts`, `trace-file.ts`, `write.ts`) stay re-exported because the frozen V1
 * *contract* and the sanitizer's read-back still name their types, and
 * `test/fixtures/legacy-sanitize/` plus `scripts/legacy/sanitize-report-v1.mjs` keep the
 * old evidence readable. The retirement is enforced by the reachable surface, not by this
 * barrel: package exports expose only `.`, `./contracts` and `./package.json` (no report
 * subpath), and no caller invokes a V1 builder.
 */

export {
  
  categoryForVerdict,
  describeOutcome,
  exitCodeFor,
  refusedOutcome,
  usageOutcome,
  type SimulationExitCode,
  type SimulationOutcome,
} from "./outcome.ts";
export { buildReportV1 } from "./build.ts";
export { renderSummary } from "./summary.ts";

export { writeReportArtifacts } from "./write.ts";
