# Frozen target: wave-gate (R4 closing-denominator baseline)

> Lane B4, pi-workflow-simulator#19. Read with docs/research/incident-corpus.md
> section 2.4 (D-1) and pi-workflow-simulator#6 section 3 (R4 row).

## 1. Provenance of the fix bytes

| Fact | Value |
| --- | --- |
| Source repository | `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/subagent-workflows` (read-only for this lane) |
| Commit | `d2ad4a01b947e8ec482b5eec337a824d5fcc9a7a` |
| Path | `dist/wave-gate.js` (the committed build artefact) |
| SHA-256 | `37fa371178b3a812cb25a024c8239fb5b96e5b50222c842d774e4df3f8560dde` |
| Size | 28596 bytes / 793 lines |
| Fixed line | 772: `const waveOk = gated && passed.length === lanesToRun.length;` |
| Fix commit | `642ae69153ac2f9914491a8bb897d8da804cdc62` (`fix(wave-gate): 多波收口分母 + G2 显式不吸收声明（#14 重开必修）`) |
| Incidents | `subagent-workflows#7` → `#14` (third-party acceptance run), ADR-016; corpus D-1 |

`fix/wave-gate.js` is a **byte-identical copy** of the committed artefact (`cp`,
re-hashed); no reformatting, no header, no comment. The guard test pins the digest,
so any edit to the frozen file is a red test instead of a silent new baseline.

## 2. Why the defect leg is a one-block revert, not a copied build

The defect is the *older* side of this incident: `7414663` introduced the
multi-wave closing check with `passed.length === waveLanes.length`, and `642ae69`
replaced it with `lanesToRun.length`. So unlike R1/R2/R3, history **has** a fixed
version - the current bytes - and that is the fix leg.

The historical defect build cannot be the defect leg, though: `642ae69` bundled a
second, unrelated change (the machine-readable
`deviation: "G2:PARTIAL_INTEGRATE_NOT_ABSORBED"` marker added to the
`LANE_NOT_PASSED` branch), and the `7414663` → `d2ad4a0` delta is
110 insertions / 10 deletions. Shipping that whole build as "the defect" would make
"only the denominator flips" unprovable: ~110 lines of unrelated behaviour would
flip with it.

The defect leg is therefore the current bytes with the **pre-fix block restored
verbatim**:

```text
7414663:dist/wave-gate.js lines 671-672 (blob SHA-256 65196059ab73e41072665277bb09d099add41488dd062b11acb89a69dd23345c, 693 lines)
	// 多波收口：只有「本波每条 lane 都过审」且「集成 + 审计双绿」才算 done
	const waveOk = gated && passed.length === waveLanes.length;
```

`patches.ts` is the executable fact: `applyR4Defect(fixBytes) === defect/wave-gate.js`
(SHA-256 `25e6f119cd5aeeb5fc875fb26dca3729e4bf595508f529d8a76f62ac360363b8`), with a
byte-diff guard of exactly {5 removed, 2 added} lines. A `diff` of the restored
block against `git show 7414663:dist/wave-gate.js` was byte-identical when this lane
captured it; the test re-pins the two historical lines as constants, so the revert
cannot quietly become "the revert plus something".

## 3. What the defect does (D-1)

Wave 1 declares two lanes; prep marks `lane-a` `MERGED` (already an ancestor of
`main`), so `lanesToRun = [lane-b]` and only `lane-b` really runs. Both branches
end up green - but `passed` only ever holds the lanes that actually ran:

```text
defect: gated && 1 === 2  -> wave 1 reported not closed -> break -> wave 2 never runs
fix:    gated && 1 === 1  -> wave 1 done -> wave 2 runs and closes
```

The fix does **not** stop counting skipped lanes from the record: wave 1 still
reports `skipped: [{ id: "lane-a", resumed: true }]` and `prep.merged: ["lane-a"]`
in both legs, and no skipped lane is re-run in either leg. Only the denominator
changes.

## 4. Scenario input, and one boundary this scenario had to work around

`args.session.repoCwd` is required by the target; it is only interpolated into
prompt text and never read by the simulator (same convention as B3's worktree
root), so it is pinned to a stable string to keep the recorded tasks reproducible.

Waves: `w1 = [lane-a, lane-b]` (lane-a pre-merged), `w2 = [lane-c]` (a *resumed*
wave: its lane is already merged into `main` and the integration branch already
contains it, hence `MERGED lane-c` + `INTEGRATED` in `prep-w2`).
`args.integrate` must be present: the denominator check only runs on the
integration branch of the multi-wave body.

**Boundary (recorded, not worked around silently):** `wave-gate`'s integrate keys
are not wave-scoped (`loop("integrate", …)` → `integrate-worker-r1` in every
wave). The real kernel refuses a repeated key with a different params fingerprint
(`Duplicate workflow key … incompatible launch params`), so a second wave that
really integrates cannot run at all - a second integrate would collide with wave
1's. This scenario therefore drives exactly one integrate launch (wave 1) and lets
wave 2 close through `INTEGRATED`; the alternative - faking a distinct integrate
task - would mean the simulator, not the target, decided the launch shape. The
collision itself is an upstream property of the frozen target and out of this
ticket's scope; it is reported to #19 rather than fixed here.

Because of that, the defect's table is a strict **subset** of the fix's: the defect
stops before `prep-w2` exists. The test pins it (every defect entry appears
verbatim in the fix table, and the difference is exactly the wave-2 block), so
"the fix continued" cannot be explained by a secretly different input.

## 5. Evidence boundary (pi-workflow-simulator#6 section 5)

`MERGED` / `INTEGRATED` / `LANE_AHEAD` are **scenario-provided structured
declarations** inside prep's output. The scenario proves that the workflow acts on
that declaration (skips those lanes, counts the denominator, closes or stops the
wave); it does **not** prove that any git fact holds. Real git facts need a
read-only fact adapter, which v0.1 does not ship.

## 6. Reproduction

```bash
node --test test/scenario/catalog-patch-derivation.test.ts
node --test test/scenario/catalog-legs.test.ts
```

Expected: the derivation guard proves `defect/wave-gate.js` is exactly
`applyR4Defect(fix/wave-gate.js)` (delta `{5,2}`, historical block verbatim). The parity
guard pins R4 defect → VIOLATION on `wrong-denominator-does-not-block-later-waves`; R4
fix → PASS.
