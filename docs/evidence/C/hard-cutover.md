# C6: the hard cutover in one place — what was deleted, what guards it, and how to roll back

Authority for this page: pi-workflow-simulator#66 (§A, §B, §D0), `#68` (the cutover itself),
`#44` Resolution §1/§2/§4, map `pi-workflow-simulator#37` ("硬切换与关图清单"), and
`docs/evidence/C/structural-guards-c5.md` (C5's per-deletion audit).

This page exists because "there is no legacy path" is a claim, and a claim about absence is
only checkable if the deleted things, the guards standing where they were, and the way to get
them back are written down in one place. C5's page is the per-mechanism audit of `#68`; this
page adds what C6 changed on top of it, and — item 3 of the ticket — states the rollback
procedure, which is **Git history only**: there is no production switch, no `--legacy`,
no `--allow-ts`, no environment variable, no dual runtime.

## 1. Deleted mechanisms (C5, still deleted)

`docs/evidence/C/structural-guards-c5.md` §1 lists all eight with the guard and the mutation
that proves the guard bites. In short: the scenario-module dynamic import and its
`defineScenario` shape check, the non-JSON default dispatch branch, the ReportV1 production
entry, `SimulationOutcome.scenarioPath`/`targetPath`, the ReportV1 export policy, the
R9–R15 TypeScript legs and `scenarios/shared/evidence.ts`, the `#36` ESM-cache mechanism,
and the shipped-build orphan problem (`dist` not cleaned before build).

## 2. What C6 changed

| # | Change | Why it is a cutover fact, not housekeeping |
| --- | --- | --- |
| 1 | `src/cli/args.ts` `USAGE_TEXT`: the `run <absolute-scenario.ts>` line became `run <absolute .scenario.json\|.pack.json>`, and the line that said `.ts/.js/.mjs keep the legacy module path` became "the only inputs this build reads; any other suffix … `scenario.unsupported-format`; no default branch, no module fallback". | The usage block is the first surface a caller reads. C5 deleted the mechanism but left the promise on the help screen (C5 review note N1), i.e. the product advertised a path it refuses. |
| 2 | `scenarios/e2e/**` (28 files) → `test/scenarios/**` via `git mv`; **bytes unchanged** (same relative depth, so every `../` inside the fixtures still resolves). | `scenarios/` was the corpus directory *and* a TypeScript fixture tree, so "scenarios/ holds only catalogs" was false. The fixtures are imported by `test/e2e/**`; they belong to the suites that own them. |
| 3 | `scenarios/tsconfig.json` deleted (not moved). | It existed to type-check the fixture tree outside the root config. With the fixtures under `test/`, `tsc -p tsconfig.json` checks them (`test/**/*.ts`), so a second config would be dead weight - and a claim that something is not type-checked. |
| 4 | `scenarios/drafts/README.md`, `scenarios/candidates/README.md` added. | The ticket requires `scenarios/` to be exactly `{catalog, drafts, candidates}`. The two non-shipping directories state their purpose and the packaging rule they rely on. |
| 5 | `test/docs/command-audit.test.ts` added. | The pages must not teach a command the product refuses. Prose is not covered by the code-side guards. |
| 6 | `test/guards/scenarios-layout.test.ts` added; `test/guards/no-legacy-scenario-path.test.ts` closed census updated (and a legacy-switch guard added). | The directory set, the "no module scenario" rule and "no escape flag" are now measured instead of asserted. |
| 7 | `npm run gate:repeat` (`scripts/gate-repeat.mjs` + `scripts/gate-repeat-summary.ts`) added; `test/guards/gate-repeat.test.ts` guards it. | #70: one green gate is not evidence if the gate is not repeatable. |

### Fixture move: the byte record

`git mv scenarios/e2e test/scenarios` with no content edit: the 28 fixture files are
byte-identical before and after (`sha256sum` of the same 28 paths, recorded in this lane's
evidence as `move-r0-01-e2e-sha256-before.txt` / `move-r0-02-e2e-sha256-after.txt`).
The only edits the move needed were the *importers* (`test/e2e/registry.ts`,
`test/e2e/outcomes.test.ts`, `test/e2e/harness.ts`, `test/e2e/registry-census.test.ts`,
`test/checks/predicates-census.test.ts`) and `knip.json`'s entry list.

## 3. Replacement guards

| Claim | Guard | Red evidence |
| --- | --- | --- |
| `scenarios/` is exactly `{candidates, catalog, drafts}`, and every non-shipping directory documents itself | `test/guards/scenarios-layout.test.ts` | written before the READMEs existed: `newguard-r0-03-scenarios-layout-red` |
| No `.ts/.js/.mjs` scenario definition survives under `scenarios/**`; the only JavaScript left is a catalog target pinned by its carrier's digest | `test/guards/scenarios-layout.test.ts` + `test/guards/no-legacy-scenario-path.test.ts` | mutation: restoring a fixture under `scenarios/e2e/` reds the closed census |
| No page shows a runnable `.ts` scenario command outside a declared historical section, and the allow-list is exact in both directions | `test/docs/command-audit.test.ts` | `newguard-r0-01-doc-audit-mut1` (stale command in `docs/USAGE.md`), `newguard-r0-02-doc-audit-mut2-history` (a "历史" heading does not buy an exemption without a pinned row) |
| The usage block states the real input rule | `test/cli/args.test.ts` | track A: the assertion was written first and red against the shipped text, then `args.ts` was fixed |
| There is no legacy switch | `test/guards/no-legacy-scenario-path.test.ts` | mutation: an accept-everything `--legacy` branch in `args.ts` reds "must be a usage error" |
| The gate is repeatable | `npm run gate:repeat` + `test/guards/gate-repeat.test.ts` | mutation: a comparison that ignores counts reds the named-drift control |

## 4. Rollback

**There is no production rollback switch, by design.** To reinstate a deleted mechanism you
must revert the commit that deleted it (`git log -- src/cli/load-scenario.ts` and the C5 merge
`4f90100`/`b884904`); the guards above then fail, which is the review you are asking for.

The guards that enforce this:

- `test/guards/no-legacy-scenario-path.test.ts` — "there is no legacy switch": every plausible
  escape flag (`--legacy`, `--allow-legacy`, `--allow-ts`, `--ts`, `--v1`, `--fallback`,
  `--no-strict`) is a named usage error for both commands, and the two dispatch modules
  (`src/cli/source-kind.ts`, `src/cli/args.ts`) contain neither `legacy` nor `fallback` in code
  (comments and string literals stripped: the usage text legitimately says "no module fallback").
- `test/cli/unsupported-format.test.ts` — four suffixes, each a real process, exit 2,
  `scenario.unsupported-format`.
- `test/guards/no-real-dispatch.test.ts` + `test/guards/dispatch-scanner.ts` — no dynamic
  import, no `createRequire`, so data cannot name a module even if someone wanted to.

## 5. `scenarios/` today, and how to check it by hand

```text
scenarios/
├── candidates/   # proposed, not approved      (README.md; never in the package)
├── catalog/      # published carriers + targets + teeth + witnesses + provenance
└── drafts/       # author-side drafts           (README.md; never in the package)
```

Machine check (the same facts the guards assert):

```bash
ls scenarios                          # exactly: candidates catalog drafts
find scenarios -name '*.ts' -o -name '*.mjs'   # empty
find scenarios -name '*.js' | sed 's#/[^/]*$##' | sort -u   # only scenarios/catalog/*/targets
node --test test/guards/scenarios-layout.test.ts
```

Two consequences of the move that a reader may trip over:

- the fixture tree the e2e suites import is now `test/scenarios/**`, so the historical
  evidence pages under `docs/evidence/B/**` still quote the pre-#66 path `scenarios/e2e/**`.
  Those pages are frozen run logs and are deliberately not rewritten; the mapping is one
  directory rename, `scenarios/e2e/<x>` → `test/scenarios/<x>`, with no content change;
- `test/scenarios/**` is fixture data, not a scenario anyone can run: the product reads only
  `.scenario.json`/`.pack.json` (see `scenarios/` above). It is excluded from no check — the
  root `tsconfig.json` type-checks it like any other test file.

## 6. Documentation command audit

`test/docs/command-audit.test.ts` scans `README.md`, `CHANGELOG.md` and every `docs/**/*.md`
for a command line that hands a `.ts/.js/.mjs` path to `run`/`validate` (or the old
`--scenario <x>.ts` flag). It reads the pages as sections, so:

- a hit in a section that does not declare itself historical is a failure naming page,
  section and the exact line;
- a hit in a section that *does* declare itself historical is still a failure unless it is
  listed in `ALLOWED_HISTORICAL_COMMANDS`, and that list is compared **both ways** (a stale
  row fails as loudly as an undeclared hit). The list is empty today: every page can state the
  JSON command instead;
- a section that carries a retired command must also carry the JSON replacement or the
  refusal name, so "history" cannot become a place where an unusable command is left alone.

`CONTRIBUTING.md` does not exist in this repository; the audit's domain is the two root pages
plus `docs/**`, and it asserts that domain against the tree (a new page joins automatically).

## 7. #70: the two gate flakes

| Instance | Root cause | Disposition | Evidence |
| --- | --- | --- | --- |
| 1. `test/differential/five-cases.test.ts` case 4, red once in 877 | The abort was triggered by `setImmediate` off the settle event, so whether the *pending* launch had been dispatched when the abort landed was decided by worker-thread message timing. The two legs could then record `open fast, settle fast, open slow` versus `open fast, open slow, settle fast`, and `compareLegs`' exact projection comparison failed on a difference the case does not care about. | **Determinised.** The case now settles `fast` only after both launches are open and aborts through `control.abort()` — two observed events, no timer. `test/differential/repeat-determinism.test.ts` repeats the arrangement 20× and requires one projection, and pins the case's invariants on every repetition. | mutation: restoring the deleted timer trigger reproduces the exact `compareLegs` assertion (`the result-table leg must reproduce every observable fact of the programmable leg`) within 1200 pairs at concurrency 8; the determinised arrangement produced 0 in 480 pairs |
| 2. `test/drafts/concurrency.test.ts`, a child writer exit 3 | `archiveRevision` creates an archive with `open wx` and *then* writes it, so a rival writer that reads the archive between creation and write sees the empty digest `e3b0c44…` and refuses with `revision-conflict` ("holds …, but its name claims …; refusing to overwrite evidence"). The test asserted "every child exits 0", which is a claim about who wins a race, not an invariant. | **Named, not retried.** The test classifies each child as `wrote` or `lost-archive-race` (exit 3 + `revision-conflict` + the exact archive-message shape) and requires at least one winner; every other exit, code or message is a hard failure. `test/drafts/concurrency.test.ts`'s teeth control pins the classifier with synthetic answers and `sha256("")` as the observed empty digest. | reproduced 6/360 children at concurrency 6 (`e3b0c44…` = sha256 of the empty byte string); mutation: loosening the classifier to accept any exit-3 refusal reds the negative control (`mut-r0-01-classifier-loosened`) |

**Residual product defect (outside this lane's file domain, reported not fixed):**
`src/drafts/write.ts` `archiveRevision` publishes an archive by `open wx` + `write`, so a
concurrent reader can observe a half-written archive and be refused. A staging-file + atomic
`link`/`rename` publication (or a create-then-fsync-then-publish sequence) would remove the
window; that change needs ownership of `src/drafts/**`, which C6 does not have.

## 8. Verify it yourself

```bash
npm run gate                 # build + check + test + check:deep
npm run catalog:check        # the committed index still describes the bytes
npm pack --dry-run --json    # dist + schemas/v2 + scenarios/catalog, nothing else
npm run check                # format + typecheck + markdown links
npm run gate:repeat 2        # two full gates, one outcome (any drift is a named refusal)
node --test test/docs/command-audit.test.ts test/guards/scenarios-layout.test.ts
```
