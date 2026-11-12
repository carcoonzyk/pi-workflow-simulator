# Structural guards restored after the R1-R8 TypeScript retirement (ticket #63, round 2 B1)

Review round 2 found that retiring the TypeScript legs (commit `314ab1d`) also retired
three **corpus-structural** invariants that no catalog test replaced, and that
`docs/evidence/C/legs-reconciliation.md` claimed were "preserved in a stronger form".
They are rebuilt here, against the **published** bytes (`scenarios/catalog/**`), never
against a fixture the test writes for itself.

This file is the audit the supervisor asked for: every deleted test file, the
assertions it carried, and the guard that covers each one now. A row is either
covered by a named assertion (`file:line`) or declared a **dropped invariant**.

## New guards

| Guard | Covers |
| --- | --- |
| `test/scenario/catalog-patch-derivation.test.ts` (7 tests) | B1 item 1: `fix == applyXFix(defect)` byte equality + line deltas + cross-incident isolation + anchor refusal, for R1/R2/R3/R4/R7 |
| `test/scenario/catalog-family-identity.test.ts` (6 tests) | B1 item 2: family fact identity - legs differ only in target and expectation, share args/checks, one fact set not N copies (R1-R2 / R3-R4 / R5-R6) |
| `test/scenario/catalog-r8-unbounded.test.ts` (3 tests) | B1 item 3: R8 unbounded form - `SIMULATION_ERROR`, `faultCodes == ["unknown-call"]`, **not** `watchdog`, fourth launch still evidence; plus the wiring of the previously unreferenced asset |
| `test/scenario/catalog-r8-prompt-elements.test.ts` (4 tests) | the retired R8 suite's mutation evidence: four prompt elements (each absence reds the named check), cap removal, "a pass costs one round" |

The frozen asset `scenarios/catalog/review-loop-budget/targets/unbounded-review.js` now has
exactly one documented home: `scenarios/catalog/review-loop-budget/witnesses/witness-unbounded-rounds.scenario.json`
(supervisor ruling 9670, task 2 - "make it a real case/witness").

## Per deleted file

### `test/scenario/r1-r2-harness.ts`, `test/scenario/r3-r4-harness.ts`, `test/scenario/r5-r6-harness.ts`

Driver helpers (`runIncident`, `fixtureDigest`, `fixtureText`, `lineDelta`, `notPassedCheckNames`,
`checkMessage`, `targetDigest`/`targetText`). They were not assertions; their jobs are now:
`runJsonScenarioCase` (product path) for the runs, and `lineDelta` re-implemented inside
`catalog-patch-derivation.test.ts:66` for the one assertion that needs it.

### `test/scenario/r1-r2-incidents.test.ts`

| Deleted assertion | Covered by |
| --- | --- |
| frozen defect digest is the committed `dist` artefact | `catalog-patch-derivation.test.ts:121` (declared `target.sha256` == shipped bytes) |
| the frozen target still carries both defect lines | `catalog-patch-derivation.test.ts:144-145` |
| `fix-r1 == applyR1Fix(defect)` / `fix-r2 == applyR2Fix(defect)` | `catalog-patch-derivation.test.ts:136-137` |
| line deltas `{3,3}` / `{1,9}` | `catalog-patch-derivation.test.ts:141-142` |
| neither fix fixes the other incident | `catalog-patch-derivation.test.ts:146-149` |
| every leg declares the digest it simulates | `catalog-patch-derivation.test.ts:121` |
| `r1Defect.target == r2Defect.target` (one frozen carrier) | `catalog-patch-derivation.test.ts:125-126` |
| the two legs differ only in target and expectation | `catalog-family-identity.test.ts:101` |
| defect/fix leg behaviour, report shape, failure names | `catalog-legs.test.ts:81` (parity) + `:115` (assertion census) + `incident-ledger.test.ts:122` |

### `test/scenario/r3-r4-truncation.test.ts`

| Deleted assertion | Covered by |
| --- | --- |
| defect/fix digests (`e07aa67e`, `b277e08e`) | `catalog-patch-derivation.test.ts:121` |
| `INFRA_RE` present exactly once | `catalog-patch-derivation.test.ts:155` |
| `fix == applyR3Fix(defect)`, delta `{1,2}` | `catalog-patch-derivation.test.ts:156-157` |
| out-of-scope lines untouched (ceilings, `PASS_RE`) | `catalog-patch-derivation.test.ts:159` |
| truncation signatures present | `catalog-patch-derivation.test.ts:161` |
| control runs the defect target | `catalog-family-identity.test.ts:171` |
| legs share args / assertions / the injected fault | `catalog-family-identity.test.ts:154` |
| only the continuation differs (business vs infra) | `catalog-family-identity.test.ts:177-191` |
| leg behaviour (rounds spent, resume key, report record) | `catalog-legs.test.ts:81` + `:115` |

### `test/scenario/r3-r4-wave-gate.test.ts`

| Deleted assertion | Covered by |
| --- | --- |
| fix/defect digests (`37fa3711`, `25e6f119`) | `catalog-patch-derivation.test.ts:121` |
| `defect == applyR4Defect(fix)`, delta `{5,2}` | `catalog-patch-derivation.test.ts:169-171` |
| historical block restored verbatim, fixed statement gone | `catalog-patch-derivation.test.ts:168-173` |
| legs share args and assertions | `catalog-family-identity.test.ts:197` |
| defect table is the fix table minus the wave-2 prep | `catalog-family-identity.test.ts:205-212` |
| defect reds only the later-waves family | `catalog-family-identity.test.ts:214` |

### `test/scenario/r5-r6-r5-incidents.test.ts`

| Deleted assertion | Covered by |
| --- | --- |
| every leg declares the digest it simulates | `catalog-legs.test.ts:127` (receipt) + `incident-ledger.test.ts:84` |
| four legs share args, result table, check set | `catalog-family-identity.test.ts:218` |
| per ending, ledger / no-ledger differ only in target | `catalog-family-identity.test.ts:231-240` |
| the missing-ledger red names one mechanism | `catalog-family-identity.test.ts:236-240` |
| runner evidence identical across the pair | `catalog-legs.test.ts:208` (broken-premise reversal) |

### `test/scenario/r5-r6-r6-incidents.test.ts`

| Deleted assertion | Covered by |
| --- | --- |
| every leg declares the digest it simulates | `incident-ledger.test.ts:84` |
| one declaration / args / results fact set, not four copies | `catalog-family-identity.test.ts:244` |
| declaration roles (writer/merger/reader, empty writes) | `catalog-family-identity.test.ts:261-286` |
| no-overlap reds only its own check | `catalog-legs.test.ts:81` (parity, four legs) |

### `test/scenario/r7-verdict-line.test.ts`

| Deleted assertion | Covered by |
| --- | --- |
| defect/fix digests (`5fdf83ea`, `2677ebc3`) | `catalog-patch-derivation.test.ts:121` |
| `fix == applyVerdictLineFix(defect)` | `catalog-patch-derivation.test.ts:182` |
| anchors present exactly once; helper verbatim; delta `{1,18}` | `catalog-patch-derivation.test.ts:178-184` |
| the patch refuses a target whose anchors are gone | `catalog-patch-derivation.test.ts:187-190` |
| six legs' verdicts and carrier classification | `catalog-legs.test.ts:81` (parity over the 6 rows) |
| four teeth mutations (PASS-anywhere / first-line / full-text fallback / decorations) | the published controls `pipeline-lanes-fix--control-{quoted-pass,conflicting-lines,decorated-verdict-line,missing-verdict}` rerun by `catalog-legs.test.ts:161`; the fix target they red on is pinned by `catalog-patch-derivation.test.ts:182` |

### `test/scenario/r8-bounded-review.test.ts`

| Deleted assertion | Covered by |
| --- | --- |
| bounded digest `848419a0` | `catalog-r8-prompt-elements.test.ts:113` + `catalog-patch-derivation.test.ts:121` (family legs) |
| unbounded digest via `R8_UNBOUNDED_TARGET` | `catalog-r8-unbounded.test.ts:88` (witness declares it; bytes hashed) |
| unbounded form ends `SIMULATION_ERROR` on `unknown-call` | `catalog-r8-unbounded.test.ts:101` |
| **not** a `watchdog` fault | `catalog-r8-unbounded.test.ts:109` |
| the fourth launch is still evidence | `catalog-r8-unbounded.test.ts:119` |
| each of the four prompt elements has teeth | `catalog-r8-prompt-elements.test.ts:77` |
| removing the cap makes the loop unbounded again | `catalog-r8-prompt-elements.test.ts:89` |
| a loop that never short-circuits reds the one-round pass control | `catalog-r8-prompt-elements.test.ts:97` |
| committed targets untouched by the mutation runs | `catalog-r8-prompt-elements.test.ts:113` |
| the three legs' verdicts and red check | `catalog-legs.test.ts:81` + `:161` (teeth rerun) |

## Note: the unbounded witness cannot be its own teeth control

`src/lifecycle/teeth.ts:57` refuses a control that declares no failing check, and a
`SIMULATION_ERROR` run has an empty failure set by construction. The witness therefore
carries the R8 family's existing teeth control (`witness-prompt-budget-missing`, whose
receipt is `teeth/bounded-review--fix-bounded-rounds-exhausted.json`) rather than a
control of its own; the exhaustion semantics are guarded by
`test/scenario/catalog-r8-unbounded.test.ts` instead of by `checkTeeth`. Repointing the
control at the witness would require `checkTeeth` to accept fault exhibits, which is a
product change outside this round's file domain.

## Dropped invariants

None. Every assertion the retired suites carried is either a standing assertion in one
of the four guards above, the existing parity/census/teeth/receipt guards, or a
re-implemented mutation over published bytes. Two rows deserve a note because their
*form* changed while the fact stayed:

- **R7's four teeth mutations** were one-shot mutations of the fix bytes ("look for
  PASS anywhere", "first line wins", "fall back to full text", "drop the decoration
  tolerance"). Their *data* is now the four published control legs of
  `pipeline-lanes-fix.pack.json` (each one is the input that breaks one of those four
  readings), and a degraded fix target is caught by the parity guard
  (`catalog-legs.test.ts:81`) because the control legs' verdict and failure set are
  pinned in `docs/evidence/C/legs-r1-r8.json`. What is *not* rebuilt is the in-test
  edit itself: the test no longer rewrites the fix bytes to prove that reading.
- **R8's unbounded target** moved from an in-memory mutation of the bounded target to a
  published witness with its own frozen asset (supervisor ruling 9670). The old
  "remove the cap" mutation is still applied in-test
  (`catalog-r8-prompt-elements.test.ts:89`) and now agrees with the published witness.
