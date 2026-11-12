/**
 * Published carrier legs for the evidence ledger (lane C3, pi-workflow-simulator#67).
 *
 * The module is named by *what these rows are* - published carrier legs, each one evidence
 * that a catalog document still describes the bytes it names - not by the batch window they
 * were authored in (`pi-workflow-simulator#84`). A window name is falsified by the next
 * batch: R16/R17 already landed here, outside R9-R13.
 *
 * These are not new corpus *incidents*: R1-R8 are the incident batches, and `INCIDENTS` stays
 * pinned to them (the ledger's own gate asserts that list). What these rows add is the
 * publication half of the #67 migration: all 25 runnable legs of R9-R13 now live in
 * `scenarios/catalog/**`, so the ledger - which resolves every leg to a published catalog
 * document, regenerates its report and compares the bytes - covers them exactly the way it
 * covers R1-R8. `pi-workflow-simulator#81` appends the two archived R16/R17 legs (Aether#557
 * and Aether#558) to the same list: they replay the identical target bytes and are green by
 * design, so they are capability legs, not a new incident batch. A carrier that stopped compiling, a target whose bytes moved, or a leg whose
 * declaration drifted would red here instead of only in a purpose-built test.
 *
 * The two `definition.ts` modules of the frozen input are **not** rows: they are shared
 * modules with no default export, never simulated (`test/scenario/r9-r13-pack.ts` reconciles
 * every committed file, including those two).
 *
 * All 27 legs are green by design: this corpus replays dispatches that went right, and the
 * proof that their checks can fail is the per-carrier teeth witness, not a red ledger leg.
 */
import type { LedgerLeg, LegKind } from "../types.ts";

/** R9's target: LivingMemory's `lm-p5-w5-loop.js`, authoring digest == published digest. */
const TARGET_R9 = {
  targetPath: "scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js",
  targetSha256: "e1a32e3694ac7da8c27d4766396246f99b5c72e8307eb53f204721809608a4a4",
} as const;

/** R10-R13's target: Aether's `governed-lane.js`, authoring digest == published digest. */
const TARGET_AETHER = {
  targetPath: "scenarios/catalog/governed-lane-barrier/targets/governed-lane.js",
  targetSha256: "d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d",
} as const;

const R9_PACK = "scenarios/catalog/round-loop-gating/loop.pack.json";
const AETHER_536_PACK = "scenarios/catalog/governed-lane-barrier/governed-lane.pack.json";

/** One green leg: the ledger's declaration is the carrier's own `expect`. */
function green(
  id: string,
  scenarioPath: string,
  caseName: string | null,
  target: { readonly targetPath: string; readonly targetSha256: string },
  kind: LegKind = "capability",
): LedgerLeg {
  return {
    id,
    kind,
    scenarioPath,
    ...(caseName === null ? {} : { caseName }),
    ...target,
    verdict: "PASS",
    failedChecks: [],
    exitCode: 0,
  };
}

const R9_CASES = [
  "clean-pass",
  "block-not-last",
  "fail-then-pass",
  "fake-pass",
  "harness-trailer",
  "integration-state-line",
  "negated-contradiction",
  "oracle-continue",
  "oracle-stop",
  "preflight-blocked-does-not-wedge",
  "preflight-unparsed-proceeds",
  "stall",
  "verdict-frontmatter",
] as const;

/** The 27 published carrier legs, in carrier order (R9-R13, then the archived R16/R17 legs). */
export const PUBLISHED_CARRIER_LEGS: readonly LedgerLeg[] = [
  ...R9_CASES.map((name) => green("r9-" + name, R9_PACK, name, TARGET_R9)),
  green("r9-resume-rounds", "scenarios/catalog/round-loop-gating/loop-resume-rounds.scenario.json", null, TARGET_R9),
  green("r10-clean-pass", AETHER_536_PACK, "clean-pass", TARGET_AETHER),
  green("r10-review-fail-then-pass", AETHER_536_PACK, "review-fail-then-pass", TARGET_AETHER),
  green("r10-clean-pass-r1", "scenarios/catalog/governed-lane-barrier/clean-pass-r1.scenario.json", null, TARGET_AETHER),
  green("r10-worker-fails-barrier", "scenarios/catalog/governed-lane-barrier/worker-fails-barrier.scenario.json", null, TARGET_AETHER, "negative-control"),
  green("r11-549-clean-pass", "scenarios/catalog/governed-lane-barrier/clean-pass-2.scenario.json", null, TARGET_AETHER),
  green("r12-548-clean-pass", "scenarios/catalog/governed-lane-barrier/clean-pass.scenario.json", null, TARGET_AETHER),
  green("r12-bounded-rounds-r3", "scenarios/catalog/governed-lane-barrier/bounded-rounds-r3.scenario.json", null, TARGET_AETHER),
  green("r13-553-clean-pass", "scenarios/catalog/governed-lane-barrier/clean-pass-3.scenario.json", null, TARGET_AETHER),
  green("r13-553-hardening-r1", "scenarios/catalog/governed-lane-barrier/hardening-r1.scenario.json", null, TARGET_AETHER),
  green("r13-553-resume-guard-r2", "scenarios/catalog/governed-lane-barrier/resume-guard-r2.scenario.json", null, TARGET_AETHER),
  green("r13-553-worker-fails-barrier", "scenarios/catalog/governed-lane-barrier/worker-fails-barrier-2.scenario.json", null, TARGET_AETHER, "negative-control"),
  // R16/R17 (pi-workflow-simulator#81): the two archived Aether legs, projected one-for-one into
  // catalog carriers. Green by design; the mutation witness is what proves their checks can fail.
  green("r16-a557-clean-pass", "scenarios/catalog/governed-lane-barrier/clean-pass-4.scenario.json", null, TARGET_AETHER),
  green("r17-a558-clean-pass", "scenarios/catalog/governed-lane-barrier/clean-pass-5.scenario.json", null, TARGET_AETHER),
];
