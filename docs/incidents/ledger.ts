/**
 * Incident evidence ledger (C1, pi-workflow-simulator#24).
 *
 * One entry per first-batch incident (`R1`-`R6` in
 * `docs/research/incident-corpus.md` section 6): the committed scenario module, the exact
 * target bytes that were simulated, the declared outcome, and the `report.json` a real
 * `simulate()` run lands.
 *
 * **The entries are the only authored source.** `docs/incidents/*.md` and
 * `docs/incidents/README.md` are rendered from them by
 * `tools/regenerate-evidence.mjs`, and `test/docs/incident-ledger.test.ts`
 * re-renders them in memory and compares, so the prose cannot drift from the data.
 *
 * Two kinds of fact are kept apart on purpose:
 *
 * - **the declared evidence** - `verdict` / `failedChecks` / `exitCode` in
 *   each entry. Those are claims: the test cross-checks them against the scenario
 *   module's own `expect` block *and* against the report the pipeline wrote.
 *   Nothing is derived from a report, so a report that disagrees is a failure
 *   instead of a new baseline.
 * - **the regenerable report path** - composed by {@link reportPathOf} with the
 *   **production** layout rule (`src/report/layout.ts`), never hand-written. The
 *   run id is pinned (`evidence-<leg id>`), so regeneration on any machine addresses
 *   exactly the same directory. `artifacts/runs/` is gitignored: the path is
 *   reproducible, the bytes are not committed, and a missing report is regenerated
 *   (or named as a failure) instead of being pretended to exist.
 *
 * Every `targetSha256` is also pinned by the scenario module itself, and every fixture
 * target's digest is quoted in its `SOURCE.md`; the test checks all three.
 */
import { join, relative, sep } from "node:path";
import { ARTIFACTS_SUBDIR, reportLayout } from "../../src/report/layout.ts";
import type { LedgerLeg } from "./types.ts";

/** Repository root, derived from this module's own location (never `process.cwd()`). */
export const REPO_ROOT = join(import.meta.dirname, "..", "..");

/** Absolute `artifacts/runs` root of this repository. */
export function artifactsRoot(): string {
  return join(REPO_ROOT, ARTIFACTS_SUBDIR);
}

/** The pinned run id of one leg; regeneration reuses it so the path is stable. */
export function evidenceRunId(leg: LedgerLeg): string {
  return `evidence-${leg.id}`;
}

/** Absolute `report.json` path of one leg, composed by the production layout rule. */
export function reportPathOf(leg: LedgerLeg): string {
  return reportLayout({
    root: artifactsRoot(),
    scenarioPath: join(REPO_ROOT, leg.scenarioPath),
    targetDigest: leg.targetSha256,
    runId: evidenceRunId(leg),
  }).reportPath;
}

/** The same path, repo-relative and POSIX, as the ledger and the docs quote it. */
export function relativeReportPath(leg: LedgerLeg): string {
  return relative(REPO_ROOT, reportPathOf(leg)).split(sep).join("/");
}

export { ALL_LEGS, INCIDENTS } from "./entries/index.ts";
export type { LedgerIncident, LedgerLeg, LegKind } from "./types.ts";
