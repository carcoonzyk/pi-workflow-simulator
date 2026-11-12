# C5: what the hard cutover deleted, and the guard for each deletion (pi-workflow-simulator#68)

Authority for this ticket: `#68` body, `#44` Resolution §1/§2/§4 (hard cutover, ESM deletion,
legacy sanitizer isolation), `#45` (delivery contract), `#36` (the ESM-cache defect),
map `pi-workflow-simulator#37` and `C5-BRIEF` §2.

This file is the C5 counterpart of `docs/evidence/C/structural-guards.md` (the C2 audit): every
production mechanism this ticket deleted, the guard that now stands where it stood, and the
**mutation** that proves the guard bites. A deletion with no guard behind it would be an
invitation to reinstate the mechanism silently, which is exactly what `#36` taught.

**How each row was proven.** The guard was first written against the un-migrated tree and observed
**red for the intended reason** (track A; `evidence/newguards-r0-04-red`), then the mechanism was
deleted and it went green. Afterwards the *old mechanism was restored* in a throwaway copy under
`/mnt/tmp` (never in the lane worktree) and the guard was observed red again, on the assertion that
names the mechanism (track B; `evidence/mut-r0-1x-*`). "Old mechanism restored" is the honest
analogue of "the old tree fails" for a ticket whose job is deletion: reverting one mechanism is what
a well-meaning but wrong future change does.

## 1. Deleted mechanisms

| # | Deleted mechanism | Where it lived | Guard that replaces it (green now / red when restored) |
| --- | --- | --- | --- |
| 1 | Scenario-module dynamic import, and the `defineScenario` shape check it fed | `src/cli/load-scenario.ts`, `src/preflight/scenario-module.ts`, their exports in `src/preflight/index.ts` and `src/cli/index.ts` | `test/guards/no-legacy-scenario-path.test.ts` (AST scan + `createRequire`/`require` census + closed `scenarios/` census) and `test/guards/no-real-dispatch.test.ts` (the loader exemption list is now empty and the retired shape is a finding). Mutation M1 (`evidence/mut-r0-11-m1-dynamic-import`): the retired loader restored under `src/cli/` reds "the scanned surface must be clean". |
| 2 | Default branch for non-JSON inputs | `src/cli/source-kind.ts` | `test/cli/unsupported-format.test.ts`: four suffixes, each a **real process** negative control, plus a closed dispatch census. Mutation M3 (`evidence/mut-r0-13-m3-source-kind-default`): `sourceKindOf` made to return `"json"` unconditionally reds all three cases ("a .ts input is exit 2, saw 0", "validate must name the refusal", "/a/b.ts must be unsupported, got json"). |
| 3 | ReportV1 production entry (`simulate`) and the legacy branches that reached it (CLI routing, Codemode tool routing, `docs/incidents/regenerate.ts`) | `src/cli/simulation.ts` | `test/cli/cli.test.ts` + `test/e2e/cli-closed-loop.test.ts` measure the whole 0/1/2/3/4 contract on JSON drafts; `test/scenario/catalog-corpus-replay.test.ts` re-runs every published case. Mutation M7 (`evidence/mut-r0-18-m7-declared-verdict`): a carrier whose declared verdict can no longer be reproduced reds "the verdict the case declares". |
| 4 | `SimulationOutcome.scenarioPath` / `targetPath` | `src/report/outcome.ts` and six producers, plus the Codemode schema | `test/report/outcome-v2-only.test.ts`: key census over the in-process outcome, the Codemode payload (vs the declared field list) and the real `--json` stdout. Mutation M2 (`evidence/mut-r0-12-m2-outcome-field`): the field restored on the interface reds "the outcome must not carry the retired duplicate field scenarioPath". |
| 5 | ReportV1 export policy (markers, basename policy, marker read-back, `--v1` dispatch) | `src/cli/sanitize/{policy,validate}.ts`, the V1 half of `run.ts` | `test/cli/legacy-sanitize-script.test.ts` runs `scripts/legacy/sanitize-report-v1.mjs` for real against the frozen golden; the product side is `test/cli/sanitize-v2*.test.ts`. Mutation M5 (`evidence/mut-r0-15-m5-script-output-drift`): one redaction dropped from the script reds "must be the frozen implementation's exact bytes". |
| 6 | TypeScript legs `scenarios/r9`…`r15`, `scenarios/shared/evidence.ts` and the differentials that loaded them | tests only | `test/scenario/catalog-corpus-replay.test.ts` (every published case), `test/scenario/r9-r13-pack-census.test.ts` (catalog documents ↔ expectation list, both ways), `test/scenario/migration-census.test.ts` ("shared is gone"). Mutation M6 (`evidence/mut-r0-16-m6-carrier-deleted`): deleting one published carrier reds the two-way reconciliation. |
| 7 | The `#36` failure surface: a module graph cached by ESM after the first import | (mechanism, not a file) | §3 below. |
| 8 | **The shipped build tree.** `tsc -p tsconfig.build.json` does not propagate deletions, and `dist/` is gitignored, so every retired module kept being compiled-into and shipped after its source was deleted (review round 0, blocker B1: 5 modules / 10 files) | `package.json` `build` (no clean) | `test/guards/dist-artifact-census.test.ts`: no artifact without a source, no source without an artifact, no built module importing a module that no longer exists, and `dist` is what `npm pack` publishes. Track A: the guard was written **before** the fix and red on the un-migrated build, naming all ten orphans (`fix1-r1-01-dist-census-red`). Mutations M8 (`fix1-r1-04-m8-orphan-artifact`): `dist/cli/load-scenario.js` re-created → "these compiled modules have no source module any more … dist/cli/load-scenario.js"; M9 (`fix1-r1-05-m9-dropped-artifact`): one emitted artifact deleted → "these source modules were not emitted into dist/: src/scenario/runner.ts". |

## 2. Retired test files → replacement, or a declared dropped invariant

| Retired | What it asserted | Where that assertion lives now |
| --- | --- | --- |
| `test/cli/loader.test.ts` | the loader accepts absolute module paths, refuses relative ones, and refuses a non-module suffix | `test/cli/unsupported-format.test.ts` (real processes, four suffixes) — the positive half (a module *is* loaded) is gone with the mechanism |
| `test/cli/consistency.test.ts` | CLI vs Codemode parity on the legacy path, incl. the 0/1/2/3/4 table | `test/cli/json-parity.test.ts` (parity) and `test/e2e/cli-closed-loop.test.ts` (the same five exit rows on JSON drafts, real process + tool) |
| `test/cli/sanitize.test.ts` | ReportV1 export end to end (markers, read-back, refusal to overwrite) | `test/cli/legacy-sanitize-script.test.ts` (same fixture, script instead of the product) + the golden bytes in `test/fixtures/legacy-sanitize/` |
| `test/scenario/r9-r13-pack-differential.test.ts` | four-axis TS-vs-JSON differential per R9-R13 leg | `test/scenario/catalog-corpus-replay.test.ts` (verdict + exact failed set per published case) |
| `test/scenario/r14-r15-pack-migration.test.ts` | the same differential for the 30 R14/R15 legs | same |
| `test/scenario/r14-r15-pack-authoring.test.ts` | the `#69` authoring-time replay (frozen `6dd0d016…` bytes, 17/17 legs) | **Dropped invariant.** See §2.1 |
| `test/scenario/r9-r13-pack-census.test.ts` (TS halves) | TS assertion ↔ JSON check census; TS files ↔ table reconciliation | the JSON-only halves stay (expectation list ↔ published documents, compile, digest, teeth); the TS-to-JSON assertion census is gone with the TS side |
| `test/scenario/r14-r15-pack-contract.test.ts` (census test) | "dropping an assertion still compiles, so the census is what catches it" | rewritten as a JSON-only control: the stripped pack still compiles *and* the behavioural guard is the one that notices; the census input (TS check names) no longer exists |
| `test/scenario/r14-r15-pack-teeth.test.ts` (TS half) | a mutated TS leg and the published JSON witness red the same mechanism | the JSON half stays: the published witness, rerun, must red exactly the declared set |
| `scenarios/e2e/errors/invalid-entry-scenario.ts` + its case | the loader refused a malformed result entry | `test/scenario/json/schema.test.ts` (the same oneOf rule at the schema level) + `test/e2e/simulation-errors.test.ts` (the table seam still raises `invalid-entry`) |

### 2.1 Declared dropped invariant: the `#69` authoring-time replay

**What it was.** Twelve R14 legs were authored against a script digest (`6dd0d016…`) that later
moved; `#69` (Q1=2) kept the authoring bytes frozen under `test/scenario/fixtures/` and replayed
each leg against them, one side TypeScript, one side JSON, asserting equality on four axes
(17/17 legs, recorded in `docs/evidence/C/r14-r15-migration.md` §2).

**Why it cannot survive the cutover.** The replay's TypeScript side *is* a scenario module loaded
from a path — the mechanism this ticket deletes. There is no way to replay "the old module against
the old bytes" without reintroducing the loader.

**What still stands instead.** (i) the machine-readable authoring anchor per carrier
(`provenance/<carrier>.json`: `authoring.sha256`, `recordedBy`, `recoverable`), guarded by
`test/scenario/r14-r15-pack-provenance.ts`; for R15 the expected digest is now a **literal** in that
guard (`AUTHORING_LIVINGMEMORY_SHA256`) precisely because the metadata can no longer be cross-checked
against a module; (ii) the frozen result table in `docs/evidence/C/r14-r15-migration.md` §2;
(iii) the current-byte behavioural replay for all 30 legs in `test/scenario/catalog-corpus-replay.test.ts`.

**What is lost.** Rewriting the frozen `6dd0d016…` fixture bytes is still caught — the provenance
guard recomputes the fixture digest and compares it with `authoring.sha256`
(`test/scenario/r14-r15-pack-provenance.ts:151-153`). What is lost is the **behavioural** replay of
those bytes: before C5, `r14-r15-pack-authoring.test.ts` re-ran the legs against them. So a fixture
whose *bytes* are unchanged but whose *semantics* moved (a target change that the case happens not
to notice) no longer reds through that path. This is stated here rather than papered over.

## 3. #36: the ESM cache is closed by absence, not by a cache-buster

`#36`'s failure was: same absolute path, content edited, re-run — the **first** evaluation was reused,
so a verdict described bytes that no longer existed (`#36` comments 9504 and 9516 carry the two
first-hand reproductions, including one in a live host session recorded on map `#37`).

**Old behaviour, measured** (`evidence/newguards-r0-04-red`): the same `.ts` path that is now refused
ran to completion — "a .ts input is exit 2, saw **0**". That is the mechanism the defect lived in.

**New tree, two independent proofs.**

1. *Structural*: there is no dynamic import anywhere in the authored surface,
   `SCENARIO_LOADER_SITES` is empty, and the retired shape scanned at its own path is a finding
   (`test/guards/no-real-dispatch.test.ts`, `test/guards/no-legacy-scenario-path.test.ts`). With no
   loader, there is no module graph to cache, so "same path, new bytes" cannot describe old code.
2. *Behavioural*: a `.ts` input is exit 2 + `scenario.unsupported-format` **before anything is read**
   (`test/cli/unsupported-format.test.ts`, and the process-boundary row in
   `test/e2e/cli-closed-loop.test.ts`).

The JSON path's own version of the same property ("same path, new bytes ⇒ new identity") is
`scenarioSha256` over the bytes read per run (`src/scenario/json/load.ts`), guarded by
`test/scenario/json/loading.test.ts` and by the catalog index's stale-entry refusal.

## 4. Notes the next lane should know (non-blocking)

- **`npm run gate` count** (978 baseline → 975 in round 0 → **979 in round 1**, +4 from the dist
  census): three TypeScript differentials and their per-leg permutations retired, while
  `catalog-corpus-replay` added 84 cases and the new guards added the rest. The count is not the
  claim; the mapping in §2 is.
- **ReportV1 builders remain in `src/report/`** (`build.ts`, `summary.ts`, `write.ts`,
  `trace-file.ts`). No production module imports them any more - the CLI/extension path is
  `json-simulation.ts` only - but they are still the frozen V1 *contract* the golden fixture and the
  legacy script's semantics are described against. Deleting them would also delete
  `validateReportV1`, which the C5 sanitizer guard uses to prove a shared copy is not a report.
  If a later lane deletes them, move that assertion with it.
- **`scripts/legacy/sanitize-report-v1.mjs` is 389 lines**, above the 300-line guideline for a
  runtime module. It is a frozen, unpackaged, single-file tool whose whole value is standing alone
  (no repository imports); splitting it would create exactly the coupling the isolation guard rejects.
- **The `dist/` tree is now measured, not assumed** (this bullet replaces the round-0 claim that
  "the built output is a transformation of `src/`", which was false: `tsc` never deletes). Round 1
  added `test/guards/dist-artifact-census.test.ts` (both directions + dangling relative edges) and
  made `npm run build` clean `dist` first; `npm pack` went from 611 to 601 entries, exactly the ten
  orphaned files of the five retired modules, and now reports zero hits for them.
