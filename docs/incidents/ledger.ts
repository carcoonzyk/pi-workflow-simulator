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
import { reportLayoutV2 } from "../../src/report/v2/layout.ts";
import { compileScenarioCase } from "../../src/scenario/compile/index.ts";
import type { JsonScenarioIdentityV2 } from "../../src/scenario/json/types.ts";
import type { LedgerLeg } from "./types.ts";
import { INCIDENTS } from "./entries/index.ts";
import { PUBLISHED_CARRIER_LEGS } from "./entries/carriers.ts";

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

/** True when the leg's scenario is a migrated JSON carrier (#63). */
export function isJsonLeg(leg: LedgerLeg): boolean {
  return leg.scenarioPath.endsWith(".scenario.json") || leg.scenarioPath.endsWith(".pack.json");
}

/**
 * The identity of one migrated leg, derived by the same compiler `validate` and
 * `run` call. A leg that no longer compiles is a named failure here rather than a
 * silent `undefined` in the layout.
 */
function identityOf(leg: LedgerLeg): JsonScenarioIdentityV2 {
  const compiled = compileScenarioCase({
    path: join(REPO_ROOT, leg.scenarioPath),
    ...(leg.caseName === undefined ? {} : { case: leg.caseName }),
  });
  if (compiled.status !== "compiled") {
    throw new Error(
      leg.id + ": the ledger names " + leg.scenarioPath + (leg.caseName === undefined ? "" : " case " + leg.caseName) +
        ", which no longer compiles (" + compiled.status + "); fix docs/incidents/entries/",
    );
  }
  return compiled.scenario.identity;
}

/**
 * Absolute `report.json` path of one leg, composed by the production layout rule
 * of the report version that leg produces: JSON carriers land under ReportV2's
 * five-segment layout, and the legacy TS path (should any leg still use it) keeps
 * ReportV1's three-segment one.
 */
export function reportPathOf(leg: LedgerLeg): string {
  if (isJsonLeg(leg)) {
    return reportLayoutV2({
      root: artifactsRoot(),
      identity: identityOf(leg),
      targetDigest: leg.targetSha256,
      runId: evidenceRunId(leg),
    }).reportPath;
  }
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

/**
 * Every leg the ledger validates: the incident corpus (R1-R8) first, then the published
 * carrier legs (`PUBLISHED_CARRIER_LEGS`) that the JSON migration added
 * (pi-workflow-simulator#67, extended by #81).
 *
 * The two lists are kept apart on purpose. `INCIDENTS` is the corpus batch - its identity and
 * order are asserted by the ledger gate - while a migrated carrier leg is evidence that a
 * published document still describes the bytes it names. Merging them would make "a new
 * carrier landed" look like "a new incident was discovered".
 */
export const ALL_LEGS: readonly LedgerLeg[] = [
  ...INCIDENTS.flatMap((incident) => incident.legs),
  ...PUBLISHED_CARRIER_LEGS,
];

export { INCIDENTS };
export type { LedgerIncident, LedgerLeg, LegKind } from "./types.ts";
