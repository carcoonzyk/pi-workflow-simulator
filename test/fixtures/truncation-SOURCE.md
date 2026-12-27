# Frozen target: parallel-chains (R3 truncation baseline)

> Lane B4, pi-workflow-simulator#19. Read with docs/research/incident-corpus.md
> section 2.2 (B-1 / B-2) and pi-workflow-simulator#6 section 3 (R3 row).

## 1. Provenance of the defect bytes

| Fact | Value |
| --- | --- |
| Source repository | `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/subagent-workflows` (read-only for this lane) |
| Commit | `d2ad4a01b947e8ec482b5eec337a824d5fcc9a7a` (`feat(#10): 交付物进 HEAD 的无条件守门（ADR-019）`) |
| Path | `dist/parallel-chains.js` (the committed build artefact the host launches) |
| SHA-256 | `e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3` |
| Size | 32472 bytes / 559 lines |
| Defect line | 119: the 13-item closed set `INFRA_RE` (see the diff in section 3); no truncation signature |
| Incidents | `subagent-workflows#20` (B-1, run `a40febef`, sub-runs `440-r2` / `440-r3`); control evidence in the same ticket (B-2: `471-r1` = `503`, `475-r2` = `timed out`) |

**The defect target is the same frozen byte-set lane B3 committed**, now published once
per family that replays it (`scenarios/catalog/*/targets/parallel-chains-defect.js`,
three byte-identical copies). `test/scenario/catalog-patch-derivation.test.ts` pins the
digest `e07aa67e…` and asserts the three copies are byte-identical, so they cannot drift
apart silently and R3 turns red if any copy ever moves. The source repository was not modified
(it still carries the same three untracked `ops/lm-*.js` files B3 recorded), `flows/`
was not touched, and `wf build` was not run.

## 2. The defect is still alive upstream (so no fixed version exists to copy)

Re-verified at the commit above (corpus section 2.7, 2026-11-09): `INFRA_RE` still
has no truncation signature; the only occurrence of `truncated` in the whole file is
`clip()`'s …[truncated] suffix. `subagent-workflows#20` is still **Open**. The
incident's own error text was

```text
Upstream response was truncated before completion (no finish event)
```

which matches neither `truncated` nor `no finish event` - so `isInfra()` returns
false, the workflow treats the provider fault as a substantive review FAIL, and
`lane()` spends a business round (`round + 1`) on it.

## 3. The fix leg (authored counterfactual - not upstream history)

`patches.ts` is the single executable source of the fix:
`applyR3Fix(defectBytes) === fix/parallel-chains.js` (SHA-256
`b277e08eb5f2f9b5d9303319301fa5e9bd5b6adc6b758b6d61c15ad1bdcb1708`). The guard test
asserts that equality, so neither the patch nor the committed fix file can be edited
alone. The delta is exactly one line replaced by two (a comment plus the extended
vocabulary):

```diff
-const INFRA_RE = /aborted|...|429|50[234]/i;
+// R3: 截断族签名（subagent-workflows#20 §1）——上游 provider 截断是环境故障，不是「票没做对」。
+const INFRA_RE = /aborted|...|429|50[234]|truncated|no finish event|response was truncated|stream (?:closed|ended) (?:early|unexpectedly)|incomplete/i;
```

The signature list is #20 §1's own ("至少覆盖") list; `response was truncated`
is subsumed by `truncated` but kept verbatim so the fix matches the ticket text.
Nothing else changes: the retry ceiling (`tries < 2`), `PASS_RE` and the
`w.runId`-gated resume path are untouched, because #20's boundary says so
("只动错误分类").

```js
// before: not infra -> lane(t, round + 1, error)  => burns a business round
// after:  isInfra(w) && w.runId -> one(resumeSpec(t, round, w)) => new key, same round
```

## 4. Scenario input (args and result tables)

The args are reconstructed for this reproduction (the incident's `ops/*.args.json`
batches belong to other projects and replaying the 8-ticket plan is out of scope):
`ai-proxy-sentinel`, `maxReview: 3`, one stage / one chain / one ticket `440`
(the ticket the two truncated sub-runs belonged to), `integrate: false` because
R3's failure point is inside the grade loop, not the integration tail.

The truncated worker result keeps the real shape and names the run id, because
`lane()`'s resume branch is gated on `w.runId`:

```js
{ ok: false, runId: "run-a40febef-440-r2", error: "Upstream response was truncated before completion (no finish event)" }
```

The **timeout control** uses the same table shape with the already-covered class
(`Subagent timed out after 3600000ms`, B-2) and runs against the *defect* target.
It is the positive control corpus §4 asks for: it proves the injected-failure
channel and the resume path work, so the defect leg's red is about the missing
*truncation* signature and not about a broken harness.

The two legs cannot share one table: the defect launches `440-w2` (business round
2), the fix launches `resume-440-r1` (re-dispatch, same round), and an entry no
launch consumes is a `unconsumed-entry` SIMULATION_ERROR by design. They therefore
share the injected fault entry verbatim and differ only in the entries that
describe the divergent continuation - which is exactly the behaviour under test.
The test pins that shape (shared prefix, disjoint continuation, same args, same
check set).

## 5. Evidence boundary (pi-workflow-simulator#6 section 5)

Everything asserted is the target's own public report and the launches it made.
The scenario does **not** claim a provider truncated anything, that the code side
was green, or that #20 has been fixed upstream. A green fix leg proves the checks
are satisfiable; it is not evidence that `parallel-chains` is fixed.

## 6. Reproduction

```bash
node --test test/scenario/catalog-patch-derivation.test.ts
node --test test/scenario/catalog-legs.test.ts
```

Expected: the derivation guard proves the published R3 fix is exactly `applyR3Fix` of the
published defect (delta `{1,2}`, out-of-scope lines untouched). The parity guard pins
R3 defect → VIOLATION on `infra-failure-does-not-consume-a-business-round`; R3 fix →
PASS; R3 timeout control (defect target) → PASS.
