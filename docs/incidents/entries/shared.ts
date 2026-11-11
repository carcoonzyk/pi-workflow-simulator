/**
 * Shared literals for every incident entry (C1, pi-workflow-simulator#24; R7/R8 by #28).
 *
 * Every frozen target byte-set is declared once here: R1/R2/R3 share one
 * `parallel-chains` baseline, and two legs that quoted the digest twice could
 * silently disagree. The `SOURCE.md` next to each fixture, the scenario module's
 * own `target` and this literal are three statements of one fact, and the ledger
 * test asserts they are equal.
 */
import type { SimulationVerdict } from "../../../src/contracts/verdict.ts";
import type { LedgerLeg, LegKind } from "../types.ts";
import { migratedLeg } from "./migrated.ts";

/** `{ path, sha256 }` of one frozen target artefact. */
export interface TargetBytes {
  readonly targetPath: string;
  readonly targetSha256: string;
}

/** `subagent-workflows` `d2ad4a0` `dist/parallel-chains.js` - the still-unfixed baseline. */
export const PARALLEL_CHAINS_DEFECT: TargetBytes = {
  targetPath: "scenarios/catalog/retry-context-continuity/targets/parallel-chains-defect.js",
  targetSha256: "e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3",
};

/** The authored R1 counterfactual (`patches.ts` `applyR1Fix`). */
export const PARALLEL_CHAINS_FIX_R1: TargetBytes = {
  targetPath: "scenarios/catalog/retry-context-continuity/targets/parallel-chains-fix-r1.js",
  targetSha256: "22694ca7d5c9aa03b078417c08e1d9be2fcbf2b913d0ba126c50c67eb7bda624",
};

/** The authored R2 counterfactual (`patches.ts` `applyR2Fix`). */
export const PARALLEL_CHAINS_FIX_R2: TargetBytes = {
  targetPath: "scenarios/catalog/delivery-declaration-gate/targets/parallel-chains-fix-r2.js",
  targetSha256: "0b6d6ce8702208adb3a4503ae485744bd0307a79ef24cee2e39ba59e7f5a33d8",
};

/** The authored R3 counterfactual: the same bytes plus the `INFRA_RE` truncation class. */
export const TRUNCATION_FIX: TargetBytes = {
  targetPath: "scenarios/catalog/infra-fault-budget/targets/parallel-chains-fix-truncation.js",
  targetSha256: "b277e08eb5f2f9b5d9303319301fa5e9bd5b6adc6b758b6d61c15ad1bdcb1708",
};

/** `dist/wave-gate.js` with the pre-fix closing denominator restored verbatim. */
export const WAVE_GATE_DEFECT: TargetBytes = {
  targetPath: "scenarios/catalog/wave-closing-denominator/targets/wave-gate-defect.js",
  targetSha256: "25e6f119cd5aeeb5fc875fb26dca3729e4bf595508f529d8a76f62ac360363b8",
};

/** `dist/wave-gate.js` at `d2ad4a0`: a real historical fixed artefact (`642ae69`, ADR-016). */
export const WAVE_GATE_FIX: TargetBytes = {
  targetPath: "scenarios/catalog/wave-closing-denominator/targets/wave-gate-fix.js",
  targetSha256: "37fa371178b3a812cb25a024c8239fb5b96e5b50222c842d774e4df3f8560dde",
};

/** R5 capability target: hands the completed lane forward in a machine-readable ledger. */
export const R5_LEDGER_TARGET: TargetBytes = {
  targetPath: "scenarios/catalog/interrupted-run-ledger/targets/interrupt-ledger.js",
  targetSha256: "f5a86299673b7af15d9edfdba46a9a0f3fbb8cea390bcc21189b4f3bfa16cdcf",
};

/** R5 targeted negative control: identical behaviour minus the ledger declaration. */
export const R5_NO_LEDGER_TARGET: TargetBytes = {
  targetPath: "scenarios/catalog/interrupted-run-ledger/targets/interrupt-no-ledger.js",
  targetSha256: "28c3c20729a75f649d7c06e3ba3165c0082abd30e764d23135013d258ecc199b",
};

/** R6: launches every declared participant concurrently, in the cwd each one was given. */
export const R6_CONCURRENT_TARGET: TargetBytes = {
  targetPath: "scenarios/catalog/concurrent-write-discipline/targets/concurrent-writers.js",
  targetSha256: "210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383",
};

/** R6: launches the same participants one after another in one worktree. */
export const R6_SERIAL_TARGET: TargetBytes = {
  targetPath: "scenarios/catalog/concurrent-write-discipline/targets/serial-writers.js",
  targetSha256: "d336cd03689f945c781e5b57e216e3b87cc04e593fb8240a8ae98b2c9ec415a9",
};

/** `subagent-workflows` `d2ad4a0` `dist/pipeline-lanes.js` - the still-unfixed #42 baseline. */
export const PIPELINE_LANES_DEFECT: TargetBytes = {
  targetPath: "scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-defect.js",
  targetSha256: "5fdf83ea258f8e7ae8567da137bf2145178c05ed7405c7a47062ddb04d7a7f46",
};

/** The authored R7 counterfactual (`fixtures/pipeline-lanes/patches.ts`): verdict line only. */
export const PIPELINE_LANES_FIX: TargetBytes = {
  targetPath: "scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-fix.js",
  targetSha256: "2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80",
};

/** R8's authored bounded counterpart (`scenarios/r8/targets/bounded-review.js`). */
export const R8_BOUNDED_TARGET: TargetBytes = {
  targetPath: "scenarios/catalog/review-loop-budget/targets/bounded-review.js",
  targetSha256: "848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0",
};

/** R8's authored unbounded form; used by the test that proves the virtual watchdog. */
export const R8_UNBOUNDED_TARGET: TargetBytes = {
  targetPath: "scenarios/catalog/review-loop-budget/targets/unbounded-review.js",
  targetSha256: "f16346158b656a243dc4f55c49539e30cc06bd01626809ecc869f398f9e02161",
};

/**
 * One leg.
 *
 * `id` is the legacy scenario stem (the report's scenario id, unchanged so the
 * evidence paths stay addressable), while `scenarioPath` is the **migrated catalog
 * document** the leg really lives in (pi-workflow-simulator#63). The translation
 * happens here, once, so no entry can be left pointing at a deleted TypeScript
 * module and the "the scenario an entry names must exist" guard keeps its meaning.
 */
export function leg(
  id: string,
  kind: LegKind,
  legacyScenarioPath: string,
  target: TargetBytes,
  verdict: SimulationVerdict,
  failedChecks: readonly string[] = [],
  exitCode = 0,
): LedgerLeg {
  const migrated = migratedLeg(legacyScenarioPath);
  return {
    id,
    kind,
    scenarioPath: migrated.document,
    ...(migrated.caseName === null ? {} : { caseName: migrated.caseName }),
    ...target,
    verdict,
    failedChecks,
    exitCode,
  };
}
