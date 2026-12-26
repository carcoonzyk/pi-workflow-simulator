import type { SimulationVerdict } from "../../src/contracts/verdict.ts";

/**
 * The ledger's data shapes (C1, pi-workflow-simulator#24).
 *
 * Kept apart from the entries so the six incident modules import types without
 * importing the ledger that re-exports them (no import cycle, no runtime edge).
 */

/** Why a leg exists in the evidence chain (design #6 sections 3-4). */
export type LegKind = "defect" | "fix" | "control" | "capability" | "negative-control";

/**
 * One simulated leg.
 *
 * `id` is the scenario file's stem, which is also the report's scenario id: the
 * pipeline derives both from the same file, so a leg cannot be registered under a
 * name the run does not use.
 */
export interface LedgerLeg {
  readonly id: string;
  readonly kind: LegKind;
  /** Repo-relative POSIX path of the committed scenario document (a catalog carrier). */
  readonly scenarioPath: string;
  /** Pack case name; absent for a single-scenario document (#63 migration). */
  readonly caseName?: string;
  /** Repo-relative POSIX path of the exact bytes the scenario simulates. */
  readonly targetPath: string;
  readonly targetSha256: string;
  /** The declared verdict the report must show. */
  readonly verdict: SimulationVerdict;
  /** The declared failed checks, in pipeline order; empty for a green leg. */
  readonly failedChecks: readonly string[];
  /** The declared CLI exit code for this leg (0 when the run matches its expectation). */
  readonly exitCode: number;
}

/** One incident: its source ticket, its boundary, and every leg that reproduces it. */
export interface LedgerIncident {
  /** Directory under `scenarios/`: `r1`..`r8` (the batch keeps growing; never pin the count here). */
  readonly id: string;
  /** File stem of `docs/incidents/<slug>.md`. */
  readonly slug: string;
  readonly title: string;
  /** Corpus reference + evidence grade (`docs/research/incident-corpus.md`). */
  readonly corpus: string;
  /** The real OneDev ticket the incident was reported in (`projectPath#number`). */
  readonly sourceIssue: string;
  readonly sourceIssueTitle: string;
  readonly relatedIssues: readonly string[];
  /** What happened, in one paragraph. */
  readonly incident: string;
  /** What the evidence does and does not prove (design #6 section 5). */
  readonly boundary: string;
  readonly legs: readonly LedgerLeg[];
}
