# Frozen target: pipeline-lanes (R7 verdict-line baseline)

> Lane R7, pi-workflow-simulator#28. Read with subagent-workflows#42 and
> `docs/incidents/entries/r7.ts`.

## 1. Provenance of `defect/pipeline-lanes.js`

| Fact | Value |
| --- | --- |
| Source repository | `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/subagent-workflows` (read-only for this ticket) |
| Commit | `d2ad4a01b947e8ec482b5eec337a824d5fcc9a7a` |
| Path | `dist/pipeline-lanes.js` (the committed build artefact the host launches) |
| SHA-256 | `5fdf83ea258f8e7ae8567da137bf2145178c05ed7405c7a47062ddb04d7a7f46` |
| Size | 15448 bytes / 323 lines |
| Incident | `subagent-workflows#42` (run `30a93162-fee4-49cc-9e81-6d6fb8482bbe`, lane `b4`) |

`defect/pipeline-lanes.js` is a **byte-identical copy** of the committed artefact: the
copy was made with `cp` and re-hashed; the ledger test pins the digest, so any edit is a
red test instead of a silent new baseline.

## 2. The defect is still alive upstream (so no fixed version exists to copy)

`subagent-workflows#42` is open. The decision site is still:

```js
const passed = PASS_RE.test(text) && !FAIL_RE.test(text);
```

i.e. the whole review text is scanned, so a PASS that quotes someone else's
`VERDICT: FAIL` is judged failed.

## 3. The fix leg is an authored counterfactual - not upstream history

`patches.ts` is the single executable source of the patch: it requires both anchors to
appear exactly once, then inserts `verdictLineOf()` and rewrites the decision to
`verdictLineOf(text) === "PASS"`. `test/scenario/catalog-patch-derivation.test.ts`
applies the patch to the published defect bytes and asserts the result is
**byte-identical** to `scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-fix.js` (SHA-256
`2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80`), so the prose here
cannot drift from the artefact the scenario runs.

## 4. What the four review texts are for

| Leg | Verdict line | Body | Expected |
| --- | --- | --- | --- |
| `defect-verdict-quoted-fail` / `fix-verdict-line-only` | `VERDICT: PASS` | quotes `VERDICT: FAIL` mid-sentence | pass |
| `control-quoted-pass` | `VERDICT: FAIL` | quotes `VERDICT: PASS` | fail |
| `control-conflicting-lines` | two lines that disagree | - | fail |
| `control-missing-verdict` | none | prose mentions `VERDICT: PASS` | fail |

## 5. Boundary

Every asserted fact is what the target returned (`report.lanes[]`) or what it handed a
child (the reviewer `task`). No real subagent ran, and no Git or ticket fact is claimed.
