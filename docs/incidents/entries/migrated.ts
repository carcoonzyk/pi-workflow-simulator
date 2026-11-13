/**
 * Legacy leg -> migrated catalog document (pi-workflow-simulator#63).
 *
 * The incident ledger was authored when every leg was a TypeScript module under
 * `scenarios/rN/`. R1-R8 are now JSON carriers under `scenarios/catalog/`, so a leg
 * has to name the document it really lives in - otherwise the ledger would keep
 * pointing at files that no longer exist and the "the scenario an entry names must
 * exist" guard would be checking prose.
 *
 * The mapping is data, in one place, and `test/docs/incident-ledger.test.ts` reads
 * it back: every key must resolve to a published catalog document and every entry
 * must be used, so a half-done repoint cannot hide.
 */

export interface MigratedLeg {
  /** Repo-relative POSIX path of the catalog document. */
  readonly document: string;
  /** Pack case name; null for a single-scenario document. */
  readonly caseName: string | null;
}

const RETRY = "scenarios/catalog/retry-context-continuity";
const DELIVERY = "scenarios/catalog/delivery-declaration-gate";
const INFRA = "scenarios/catalog/infra-fault-budget";
const WAVE = "scenarios/catalog/wave-closing-denominator";
const LEDGER = "scenarios/catalog/interrupted-run-ledger";
const WRITES = "scenarios/catalog/concurrent-write-discipline";
const VERDICT = "scenarios/catalog/verdict-line-authority";
const BUDGET = "scenarios/catalog/review-loop-budget";

/**
 * Legacy `scenarios/rN/<stem>.ts` -> the catalog document that replaced it.
 *
 * Module-internal since pi-workflow-simulator#95 (wave 10): the ledger reads it through
 * `migratedLeg()`, which refuses an unknown path by name, and the census reaches the
 * rows through that same accessor instead of enumerating the map from outside.
 */
const MIGRATED_LEGS: Readonly<Record<string, MigratedLeg>> = {
  "scenarios/r1/defect-retry-loses-context.ts": { document: RETRY + "/parallel-chains-r1-defect.scenario.json", caseName: null },
  "scenarios/r1/fix-retry-carries-context.ts": { document: RETRY + "/parallel-chains-r1-fix.scenario.json", caseName: null },
  "scenarios/r2/defect-undelivered-counted-as-passed.ts": { document: DELIVERY + "/parallel-chains-r2-defect.scenario.json", caseName: null },
  "scenarios/r2/fix-undelivered-not-counted.ts": { document: DELIVERY + "/parallel-chains-r2-fix.pack.json", caseName: "fix-undelivered-not-counted" },
  "scenarios/r2/control-delivered-still-passes.ts": { document: DELIVERY + "/parallel-chains-r2-fix.pack.json", caseName: "control-delivered-still-passes" },
  "scenarios/r3/defect-truncation-burns-round.ts": { document: INFRA + "/parallel-chains-r3-defect.pack.json", caseName: "defect-truncation-burns-round" },
  "scenarios/r3/control-timeout-already-infra.ts": { document: INFRA + "/parallel-chains-r3-defect.pack.json", caseName: "control-timeout-already-infra" },
  "scenarios/r3/fix-truncation-is-infra.ts": { document: INFRA + "/parallel-chains-r3-fix.scenario.json", caseName: null },
  "scenarios/r4/defect-wrong-denominator.ts": { document: WAVE + "/wave-gate-defect.scenario.json", caseName: null },
  "scenarios/r4/fix-denominator-excludes-skipped.ts": { document: WAVE + "/wave-gate-fix.scenario.json", caseName: null },
  "scenarios/r5/stop-ledger.ts": { document: LEDGER + "/interrupt-ledger.pack.json", caseName: "stop-ledger" },
  "scenarios/r5/timeout-ledger.ts": { document: LEDGER + "/interrupt-ledger.pack.json", caseName: "timeout-ledger" },
  "scenarios/r5/stop-no-ledger.ts": { document: LEDGER + "/interrupt-no-ledger.pack.json", caseName: "stop-no-ledger" },
  "scenarios/r5/timeout-no-ledger.ts": { document: LEDGER + "/interrupt-no-ledger.pack.json", caseName: "timeout-no-ledger" },
  "scenarios/r6/same-cwd-overlap.ts": { document: WRITES + "/concurrent-writers-same-cwd.scenario.json", caseName: null },
  "scenarios/r6/different-cwd.ts": { document: WRITES + "/concurrent-writers-different-cwd.scenario.json", caseName: null },
  "scenarios/r6/read-only-overlap.ts": { document: WRITES + "/concurrent-writers-reader.scenario.json", caseName: null },
  "scenarios/r6/serial-same-cwd.ts": { document: WRITES + "/serial-writers.scenario.json", caseName: null },
  "scenarios/r7/defect-verdict-quoted-fail.ts": { document: VERDICT + "/pipeline-lanes-defect.scenario.json", caseName: null },
  "scenarios/r7/fix-verdict-line-only.ts": { document: VERDICT + "/pipeline-lanes-fix.pack.json", caseName: "fix-verdict-line-only" },
  "scenarios/r7/control-quoted-pass.ts": { document: VERDICT + "/pipeline-lanes-fix.pack.json", caseName: "control-quoted-pass" },
  "scenarios/r7/control-conflicting-lines.ts": { document: VERDICT + "/pipeline-lanes-fix.pack.json", caseName: "control-conflicting-lines" },
  "scenarios/r7/control-decorated-verdict-line.ts": { document: VERDICT + "/pipeline-lanes-fix.pack.json", caseName: "control-decorated-verdict-line" },
  "scenarios/r7/control-missing-verdict.ts": { document: VERDICT + "/pipeline-lanes-fix.pack.json", caseName: "control-missing-verdict" },
  "scenarios/r8/defect-prompt-budget-missing.ts": { document: BUDGET + "/parallel-chains-r8-defect.scenario.json", caseName: null },
  "scenarios/r8/fix-bounded-rounds-exhausted.ts": { document: BUDGET + "/bounded-review.pack.json", caseName: "fix-bounded-rounds-exhausted" },
  "scenarios/r8/control-pass-first-round.ts": { document: BUDGET + "/bounded-review.pack.json", caseName: "control-pass-first-round" },
};

/** The migrated document for one legacy leg path; unknown paths are a ledger defect. */
export function migratedLeg(legacyPath: string): MigratedLeg {
  const found = MIGRATED_LEGS[legacyPath];
  if (found === undefined) {
    throw new Error(
      legacyPath + " has no migrated catalog document; add it to docs/incidents/entries/migrated.ts or the incident ledger points at a file that does not exist",
    );
  }
  return found;
}
