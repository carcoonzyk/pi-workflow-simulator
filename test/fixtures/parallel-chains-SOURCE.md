# Frozen target: parallel-chains (R1 / R2 incident baseline)

> Lane B3, pi-workflow-simulator#18. Read with docs/research/incident-corpus.md
> section 2.3 / 2.7 (C-1, A-2) and pi-workflow-simulator#6 section 3 / section 5.

## 1. Provenance of `defect/parallel-chains.js`

| Fact | Value |
|---|---|
| Source repository | `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/subagent-workflows` (read-only for this lane) |
| Commit | `d2ad4a01b947e8ec482b5eec337a824d5fcc9a7a` (`feat(#10): 交付物进 HEAD 的无条件守门（ADR-019）`) |
| Path | `dist/parallel-chains.js` (the committed build artefact) |
| SHA-256 | `e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3` |
| Size | 32472 bytes / 559 lines |
| Mother file | `flows/parallel-chains.js` at the same commit, SHA-256 `15179b3aac41857da310500969dee886af7ee50341d7dcc474b7d75e9fa3373b` (505 lines) |
| Incidents | `subagent-workflows#21` (C-1, retry loses context), `subagent-workflows#22` (A-2, zero-delivery false green, run `a40febef`) |

`defect/parallel-chains.js` is a **byte-identical copy** of the committed artefact:
no reformatting, no added header, no comment, no injected defect. The copy was made
with `cp` and re-hashed; `test/scenario/catalog-patch-derivation.test.ts` pins the digest of
the published copy, so any edit to the frozen file is a test failure instead of a silent
new baseline.

Why the `dist` artefact and not `flows/`: per the source repo's README, `dist/x.js`
is the self-contained single file the host actually launches
(`subagent({ workflow: "<abs>/dist/x.js" }`), while `flows/` is the mother source that
`node wf.mjs build` concatenates. #18 asks for the committed dist product, and the
dist is what the incident ran. This lane did **not** run `wf build`, did **not**
touch `flows/`, and did **not** modify the source repository (its worktree already
carried three untracked `ops/lm-*.js` files before this lane read it; left as is).

## 2. Both defects are still alive upstream (so no fixed version exists to copy)

Re-verified at the commit above (corpus section 2.7):

| Incident | Line in `dist` | Text | Status |
|---|---|---|---|
| C-1 / R1 | 313 | `task: reviewerTask(t, round && null)` | still present |
| A-2 / R2 | 116 | `const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output));` | still present |

The *defect* baseline is therefore a real historical artefact, but the *fix* leg
cannot be one. That is not license to invent history: the fix legs are marked below
as authored counterfactuals, and their bytes are machine-derived from the frozen
defect by a documented patch.

## 3. The fix legs (authored counterfactuals - not upstream history)

`patches.ts` in this directory is the single executable source of both patches.
`test/scenario/catalog-patch-derivation.test.ts` applies it to the published defect bytes
and asserts the result is **byte-identical** to the published fixes
(`scenarios/catalog/retry-context-continuity/targets/parallel-chains-fix-r1.js`,
`scenarios/catalog/delivery-declaration-gate/targets/parallel-chains-fix-r2.js`)
(SHA-256 `22694ca7d5c9aa03b078417c08e1d9be2fcbf2b913d0ba126c50c67eb7bda624`) and
`fix-r2/parallel-chains.js` (SHA-256
`0b6d6ce8702208adb3a4503ae485744bd0307a79ef24cee2e39ba59e7f5a33d8`). A hand edit on
either side of that equality is a red test, so this prose cannot drift from the
artefact.

### R1: thread the worker result into the reviewer spec (3 lines removed, 3 added)

```diff
-const reviewSpec = (t, round, tries) => ({
+const reviewSpec = (t, round, tries, w) => ({
...
-  task: reviewerTask(t, round && null),
+  task: reviewerTask(t, w),
...
-  return one(reviewSpec(t, round, k)).then((r) => {
+  return one(reviewSpec(t, round, k, w)).then((r) => {
```

`reviewerTask(t, w)` already did `clip(w && w.output, 5000)`; the section was empty
only because no caller ever passed `w`. The fix touches exactly the three lines
needed to hand it over, and nothing else.

### R2: read the delivery declaration before calling a ticket a pass (1 line replaced, 1 added)

```diff
-const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output));
+// R2: PASS is a text declaration; delivery is a separate machine declaration.
+const DELIVERY_RE = /ticket_delivered\s*[:：]\s*(?:\*\*|__|`)?\s*(true|false)/i;
+const deliveryClaim = (t) => { const m = DELIVERY_RE.exec(String(t || "")); return m ? m[1].toLowerCase() === "true" : null; };
+const undelivered = (r) => Boolean(r && r.ok && deliveryClaim(r.output) === false);
+const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output) && !undelivered(r));
...
     if (isPass(r)) return { ticket: t.ref, ok: true, stage: "pass", rounds: round };
+    if (undelivered(r)) return { ticket: t.ref, ok: false, stage: "undelivered", rounds: round, review: clip(r && r.output, 2500) };
```

Terminal on purpose: an undelivered ticket is a delivery failure, not a review-round
transgression, so it must not silently burn `maxReview` rounds (the scenario asserts
the launch count stays at two).

Neither fix leg fixes the other incident (asserted in the guard test), so a green
leg cannot be explained by collateral repair.

### Positive control for R2 (`delivery-declaration-gate/parallel-chains-r2-fix.pack.json`, case `control-delivered-still-passes`)

An "undelivered is not counted" check is also satisfied by a gate that refuses
*everything* - a worse regression than the incident. So the R2 fix target additionally
runs one control leg whose reviewer declares `ticket_delivered: true`; its table and
checks are genuinely different (there is no undelivered declaration in it), so it is
counted as a control, never as "the fix leg turned green".

## 4. Scenario input (args and result tables)

The args live in the published catalog documents (`scenarios/catalog/retry-context-continuity/`
and `scenarios/catalog/delivery-declaration-gate/`) and are **reconstructed for this
reproduction**, not
copied from an incident args file: the incident's own `ops/*.args.json` batches belong
to other projects, and replaying the 8-ticket / multi-stage plan is out of scope for a
single-incident scenario. The reconstruction keeps the incident's shape -
`ai-proxy-sentinel`, `maxReview: 3`, one stage, one chain, one ticket - and turns the
integration tail off (`integrate: false`), because R1's and R2's failure points are
inside the grade loop, not in the integration segment.

- R1 ticket `475`: the corpus names `475-r2` / `475-r2-t1` (C-1) explicitly.
- R2 ticket `504`: A-2 names no ticket; `504` is the reviewer pair of the same run that
  corpus F-1/F-2 dissects (`504-r1` fabricated review vs `504-r2` anchored review).
  Recorded as an assumption, not as a fact about A-2.

`session.worktreeRoot` is a fixed string (`/mnt/tmp/pi-workflow-simulator/parallel-chains`).
The target only interpolates it into prompt text; the simulator never touches that
path. Pinning it keeps the recorded task text reproducible.

## 5. Evidence boundary (pi-workflow-simulator#6 section 5)

- R1 asserts only on **prompt text the target itself wrote** (`calls[].params.task`).
- R2 supplies `ticket_delivered: false` as a **scenario-provided structured
  declaration** inside the reviewer's output. The scenario proves that the workflow
  accepts or ignores that declaration; it does **not** prove that any ticket was
  really undelivered, that a commit is missing, or that any Git fact holds. Real
  external facts need a read-only fact adapter, which v0.1 does not ship (#6 section 5).
- A green fix leg proves the checks are satisfiable; it is not evidence that either
  workflow has been fixed upstream.

## 6. Reproduction

```bash
node --test test/scenario/catalog-patch-derivation.test.ts
node --test test/scenario/catalog-legs.test.ts
```

Expected: the derivation guard proves each published fix is exactly the patch of the
published defect (byte equality, line deltas, cross-incident isolation, anchor refusals,
declared digests). The legs' verdicts are pinned by the parity guard against
`docs/evidence/C/legs-r1-r8.json`: R1 defect -> VIOLATION on
`retry-carries-current-worker-output`, R1 fix -> PASS, R2 defect -> VIOLATION on
`undelivered-not-counted-as-passed`, R2 fix -> PASS, plus the R2 positive control
(delivered -> PASS).
