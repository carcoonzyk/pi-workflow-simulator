# Launch projection fidelity: `outputReference` / `artifactPaths`

pi-workflow-simulator#66 (B1), closing pi-workflow-simulator#30's third closing condition
(comment 9499). Diagnosed by the C6b round on the same bytes; fixed here.

## 1. The fact the boundary was dropping

A handler's child result is not just `{ ok, output }`. When a launch is bound to a file, the
host reports **where the result was saved** and **which files the child produced**:

```ts
// src/vendor/pi-subagents/workflows/scripted-workflow.ts (vendored host contract)
outputReference?: string;   // :1136 - where the result was saved, in the host's own words
artifactPaths: string[];    // :1144 - files the child runtime produced
```

The published catalog already relied on it: every `results[]` entry of the R14/R15 carriers
spells `outputReference` (`wayfinder-a552.pack.json`), and both carrier targets use the
pair to decide whether the report they *bound* with `params.output` is the report they *got back*
(`targets/wayfinder-loop.js:309-318`, `targets/lm-delivery-loop.js` `reportMissing`).
That refusal is a **separate** result (`STATUS.REPORT_MISSING`, `rejection: "report-missing"`),
deliberately not collapsed into "the verdict line did not parse".

## 2. Old behaviour (the defect, not a missing feature)

```ts
// src/kernel/launch-bridge.ts, before this change
function toKernelResult(key, result) {
  return { key, ok: result.ok, output: result.output, artifactPaths: [], ... };
}
```

and `src/contracts/launch.ts`'s `LaunchChildResult` declared neither field, so a scenario could
not even spell a child result the host really returns. Two consequences, both measured:

1. `artifactPaths` was **hard-coded to `[]`** and `outputReference` was dropped, so a scenario's
   report-binding criterion could only ever compare the bound path with itself - it was
   unfalsifiable, and `REPORT_MISSING` was unreachable dead code in both published carriers.
2. A scenario author writing `outputReference` in a `results[]` entry was writing a field the
   simulator silently ignored: the value looked supported in the document and never arrived.

The trace was not the problem: the raw child result in `call.settled` already carried the path
(the C6b probe measured `rec.outputReference === ""` *inside* the target while the trace held it).
Only the projection onto the kernel result was lossy.

## 3. New contract

- `src/contracts/launch.ts` `LaunchChildResult` declares `outputReference?: string` and
  `artifactPaths?: readonly string[]`, documented as the host's own statement rather than a value
  the simulator may derive.
- `src/kernel/launch-bridge.ts` `toKernelResult()` carries both through: `artifactPaths` becomes
  `[]` only when the child reported none (a copy, so a readonly projection never aliases the
  kernel's mutable field), and `outputReference` appears only when it was reported.
- Nothing is fabricated. `test/kernel/projection-fidelity.test.ts` pins both directions: the pair
  survives when reported, and an absent reference stays absent (`artifactPaths: []`, no
  `outputReference` key) instead of defaulting to the bound path.

## 4. Why this is not a legacy switch

There is no mode, flag, default or fallback here. A switch would let a run *choose* which shape
the boundary has; this change makes the boundary have one shape, the one the vendored contract
already documents. Concretely:

- no CLI/Codemode option, no environment variable, no scenario field selects it, so there is no
  second code path to keep alive and nothing to deprecate later;
- it is additive in the type sense only - every existing scenario that omits the fields behaves
  exactly as before, which the negative control asserts;
- the deleted legacy mechanisms (`scenario.unsupported-format`, the ReportV1 sanitizer, the
  scenario-module loader) all had a *second* executable path. This has none: the projection has
  one branch, and the only new observable is the host's own data arriving where the host said it
  would.

## 5. #30's third condition: the `report-missing` leg

`scenarios/catalog/workflow-verdict-routing/wayfinder-a552.pack.json` gains the case
`report-missing` (`workflow-verdict-routing/wayfinder-a552--report-missing`): the reviewer
launch is bound to `review-round-0.md` and its receipt reports `review-round-1.md`, so the lane
stops with `status: "REPORT_MISSING"`, `rejection: "report-missing"`, `verdict: "UNKNOWN"`,
zero repair rounds and no `fix-` launch at all (nine checks).

Diff half of the leg. **This leg has no TypeScript counterpart**: C5
(pi-workflow-simulator#68) deleted the `scenarios/r14-*` / `r15-*` modules and the differentials
that loaded them, so there is no second language to compare against. The differential is
*within* the JSON contract instead, and it is the same trajectory on both sides:

| document | claim | observed |
| --- | --- | --- |
| the case `report-missing` | a missing report is its own refusal | `PASS` (all nine checks) |
| `witnesses/wayfinder-a552-mut-report-missing.scenario.json` (identical `results`, same pinned target) | a missing report is merely an unparsed verdict | `VIOLATION` on exactly `missing-report-is-treated-as-an-unparsed-verdict/{status,rejection}` |

The receipt `teeth/wayfinder-a552--report-missing.json` is a real rerun (reference /
case / `witnessSha256` / verdict / measured failure set / declared failure set), not a
transcription: `test/scenario/report-missing-carrier.test.ts` reruns both documents, per carrier,
and compares the receipt with the measured set.

### 5.1 The second carrier (pi-workflow-simulator#74)

Both published targets carry the refusal branch, but #66 shipped the leg on
`wayfinder-a552` only: `reportMissing()` in `targets/lm-delivery-loop.js` had no case
at all, so breaking it turned **nothing** red (C7 round 1, N1; V2 re-check agreed). #74 adds the
same leg to `scenarios/catalog/workflow-verdict-routing/delivery.pack.json`:

| item | what it is |
| --- | --- |
| case `report-missing` | ten checks: the exact two-launch sequence, the path the review was bound to, `REPORT_MISSING` / `report-missing`, `rejection != verdict-unparsed`, `verdict: UNKNOWN`, `ok: false` on lane and run, zero `fix` and zero `integrate` launches |
| `witnesses/delivery-mut-report-missing.scenario.json` | identical `results`, identical `args`, same pinned target; the criterion collapsed to `REVIEW_UNPARSED` / `verdict-unparsed` |
| `teeth/delivery--report-missing.json` | a real rerun: `VIOLATION` on exactly `missing-report-is-treated-as-an-unparsed-verdict/{status,rejection}`, `decisionRef pi-workflow-simulator#74` |

The trajectory is that pack's own (not a copy of a552's paths): the review is bound to
`/mnt/tmp/evidence/r15/A0/reports/review-round-0.md` and its receipt names
`review-round-1.md`. The `integrate` zero is a **landmine**, not a claim about today's loop
(that carrier has no integration stage); the exhaustive "nothing ran after the refusal" claim is
the `launch.sequence@1` pin to exactly work→review, which reds on any third launch.

What makes it a guard rather than a second copy of the same assertion: the census moved out of
the test body into `test/scenario/report-missing-legs.ts`, so
`report-missing-carrier.test.ts` is two carriers × five claims plus one walk of the published
tree that requires the set of carriers publishing a `report-missing` case to equal the census,
and `r14-r15-pack-contract.test.ts` reconciles every published pack's case names against
`ALL_LEGS ∪ REPORT_MISSING_LEGS` in both directions (it had excluded the a552 pack from that
census by prose before; now both packs are walked from the tree). Deleting the published case
reds eight tests by name, and the mutation evidence below is carrier-scoped: only the
livingmemory leg goes red, so the new leg is the only thing guarding that target.

## 6. What this change does *not* do

- It does not touch a single published target byte: `targets/*.js` and their pinned digests are
  unchanged, and the index rebuild moves only the rows the new case and witness add.
- It does not change the schema: `schemas/v2/**` already allowed `outputReference` in a
  `results[]` entry - the value was accepted and then dropped at run time, which is why the fix
  belongs to the projection and not to the envelope.
- The *empty-body* half of `reportMissing()` ("the bound path produced no report content") stays
  unreachable by construction: dispatch always binds `params.output`, so the harness trailer
  makes the returned body non-empty. The leg exercises the reference-mismatch half, which is the
  half a scenario can express.

## 7. Evidence

| what | where |
| --- | --- |
| red: the projection drops both fields (`artifactPaths: []`, no `outputReference`) | `/mnt/tmp/evidence/pi-workflow-simulator-v2/S6/C6c/evidence/red-r0-03-projection-dropped/` |
| green: the same test bytes pass after the passthrough | `…/green-r0-04-projection-carried/` |
| mutation A: restore `artifactPaths: []` in a `/mnt/tmp` copy | `…/mut-r0-10-projection-reverted-fresh/` - reds `projection-fidelity` and the case, naming the five `REPORT_MISSING` checks |
| mutation B: make the target's `reportMissing()` a no-op (copy, digest re-pinned) | `…/mut-r0-11-target-criterion-noop/` - reds the same five checks |
| mutation C: delete one assertion from the published case (copy) | `…/mut-r0-12-assertion-deleted/` - the behavioural test stays green and the census reds *by name* |
| #74 red: the livingmemory leg does not exist yet | `/mnt/tmp/evidence/pi-workflow-simulator-v2/S8/C74/evidence/red-r0-03-carrier-missing-leg/` - six reds, each naming `publishes no case named 'report-missing'`; the a552 half stays green |
| #74 mutation D: `reportMissing()` made a no-op in a `/mnt/tmp` copy, digest re-pinned, receipt regenerated | `…/S8/C74/evidence/mut-r0-12-target-criterion-noop-clean/` - exactly one red, and it names `a-mismatched-receipt-is-a-named-refusal/{status,rejection}` (+ `verdict-unknown`, `lane-ok`, `run-ok`); a552 green |
| #74 absence: delete the published case from a `/mnt/tmp` copy | `…/S8/C74/evidence/absent-r0-13-case-deleted/` - eight named reds (`publishes no case named …` + `the census list and the published cases must be the same set`) |
