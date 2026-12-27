# Changelog

本仓库遵循 [Keep a Changelog](https://keepachangelog.com/) 格式；
版本号通过手动编辑此处 + 打 tag 发布（单包仓库，不引入 changesets）。

## [Unreleased]

### Added

- `docs/decisions/ADR-002-export-surface-governance.md`: the nine rulings behind
  `npm run check:exports` — mechanism boundary, the reviewed ledger, the published contract and
  vendor parity, the shrink-only actionable baseline, reanchor, input fingerprints and reviewed
  re-freezes, exception runtime probes, the `production-cascade` class, and the nine teeth with
  their diagnostics contract — plus the measured state at the S5 freeze. The two policies #96
  could only declare there (`legalProfileCheck` and the closed consumer grammar) are executed
  since #102, so the ADR now records their derivation instead of an open gap.
- `CONTEXT.md` gains the export-surface vocabulary (Export Surface, Scan Profile, Logical
  Finding, Actionable / Legal / Unclassified, Production Cascade, Reanchor, Census Change,
  Census Build, Export-Surface Ledger) so the ADR, the ledger and the term list share one
  wording.
- `npm run gate:repeat [runs]` (`scripts/gate-repeat.mjs`, pure comparison in
  `scripts/gate-repeat-summary.ts`): runs the whole gate N times and requires one outcome,
  comparing exit codes *and* test counts, with an unmeasurable run treated as a mismatch
  rather than agreement (pi-workflow-simulator#70).
- `test/docs/command-audit.test.ts` + `test/docs/command-pages.ts`: no page a caller can reach may
  hand a `.ts`/`.js`/`.mjs` path to `run` or `validate` outside a declared historical section. The
  domain is the repository-root pages, `docs/**` **and** the shipped `scenarios/catalog/**/SOURCE.md`
  pages, asserted against the tree both ways, with a synthetic positive control over those page
  shapes; the allow-list is compared both ways.
- `test/guards/scenarios-layout.test.ts`: `scenarios/` is exactly `{candidates, catalog, drafts}`,
  no module scenario lives under it, and the only JavaScript left is a catalog target pinned by
  its carrier's digest.
- `test/differential/repeat-determinism.test.ts`: the abort-after-one-settles arrangement is
  repeated and must produce one projection every time (pi-workflow-simulator#70).
- Align the existing simulator with pi-ts-toolkit without replacing its contracts, kernel, scenarios or evidence.
- Build the real extension to dist while retaining the native TypeScript node:test suite and public contracts.
- Add build/check/test/check:deep gates, the standard toolkit loading guard and CI on Node 24.
- `scripts/legacy/sanitize-report-v1.mjs`: the frozen ReportV1 export, offline and unpackaged, with a
  byte-identical golden fixture (`test/fixtures/legacy-sanitize/`).
- `test/scenario/catalog-corpus-replay.test.ts`: every published carrier case re-runs and must land on
  its own declared verdict and failure set — the JSON-only replacement for the retired TypeScript differentials.
- Named refusals: `scenario.unsupported-format` (issue code `unsupported-format`) with the actual suffix in
  the message, exit 2, no read and no launch.

### Changed

- Legal export categories are profile-checked (pi-workflow-simulator#102):
  `public-contract.json#entries[].profiles` carries one reviewed profile set per audited
  identity and `manifest.vendorParity[].profiles` one per derived `modulePrefix`, so the
  vendor class is bound by a rule instead of 55 hand-written entries. `diff.mjs` runs
  `profilesBeyond` on both legal categories; an out-of-ledger profile is `NEW_PROFILE`
  (identity / beyond / declared / classification) counted as `newProfile`, never as legal,
  and a record without `profiles` is `REGISTRY_SCHEMA_INVALID`. `policies.legalProfileCheck`
  now reports `enforced: true` with the derivation of each side and no pointer at a closed
  ticket. The measured population is unchanged: legal 78 (21 + 2 + 55), `newProfile` 0.
- The exception consumer grammar has three derivable forms (pi-workflow-simulator#102):
  `package.json#scripts.<name>`, `package.json#pi.extensions.<index>` (mapped back through
  `tsconfig.build.json` `outDir`→`rootDir`, the only legal way to name a `dist` consumer) and
  `file#<bin|tools|scripts>/<path>` for a first-party runtime file. `file#src/…`,
  `file#test/…`, `file#dist/…` and any unregistered root are `REGISTRY_SCHEMA_INVALID` with the
  grammar echoed; an unresolvable derivation fails closed with a reason on
  `STALE_EXCEPTION_CONSUMER` instead of silently shrinking the set.
- `config/export-surface/README.md` documents the current mechanism instead of the frozen one:
  how to run the guard and read its report, the baseline/anchor/reanchor contract, and a table of
  all 39 drift codes with what clears each. `README.md` now names `npm run check:exports` next
  to the other gate commands (`docs/USAGE.md` is line-anchored by the exception ledger's
  evidence, so it is left byte-identical).
- The CLI usage block now states the rule the dispatch enforces: `.scenario.json`/`.pack.json`
  are the only inputs, every other suffix is exit 2 + `scenario.unsupported-format`, with no
  default branch and no module fallback. The old line still advertised `.ts/.js/.mjs` as the
  "legacy module path" after the #68 cutover deleted it (C5 review note N1).
- `scenarios/e2e/**` (29 fixture files) moved to `test/scenarios/**` with its bytes unchanged,
  and `scenarios/tsconfig.json` was deleted: `scenarios/` is now exactly `candidates/`,
  `catalog/` and `drafts/`, each non-shipping directory documenting itself
  (pi-workflow-simulator#66 D0).
- `test/differential/five-cases.test.ts` case 4 arms its abort from two observed kernel events
  instead of a `setImmediate`, and `test/drafts/concurrency.test.ts` names the archive race a
  losing child writer can hit instead of asserting every child exits 0 (#70).
- Documentation figures corrected against the one-hand evidence: the fixture move is 29 files (not
  28) and the archive race reproduced 2/360 children (not 6/360) in
  `docs/evidence/C/hard-cutover.md`; the catalog ships 11 families (not 10) in `README.md`; the
  "nothing reds" claim about the frozen authoring fixture in
  `docs/evidence/C/structural-guards-c5.md` was wrong - its bytes are digest-guarded, only the
  behavioural replay is gone.

### Known gap

- `pi-workflow-simulator#30`'s third closing condition: **closed in C6c** (`pi-workflow-simulator#66`).
  The child-result projection now carries `outputReference` / `artifactPaths`
  (`src/contracts/launch.ts`, `src/kernel/launch-bridge.ts`), so the published carriers'
  `reportMissing()` path-mismatch branch is reachable; `workflow-verdict-routing/wayfinder-a552`'s
  `report-missing` case drives it, and its witness fails if `report-missing` is conflated with
  `verdict-unparsed`. The *empty-output* half of that branch remains masked by the host trailer (an
  output-bound child always ends with one) and is **not** claimed as covered. Evidence:
  `docs/evidence/C/projection-fidelity.md`.

### Removed

- **Hard cutover to JSON v2 (`pi-workflow-simulator#68`)**: the scenario-module loader
  (`src/cli/load-scenario.ts`), the `defineScenario` shape checker (`src/preflight/scenario-module.ts`)
  and the ReportV1 production entry (`src/cli/simulation.ts`) are deleted, with every export and every
  legacy branch that reached them. `.ts`/`.js`/`.mjs`/`.yaml` inputs are now refused by name.
- `SimulationOutcome.scenarioPath` / `targetPath`: ReportV2's `scenarioIdentity` is the only identity a
  new outcome carries (CLI JSON, Codemode payload and schema all narrowed to match).
- The ReportV1 branch of `sanitize` (policy, marker read-back and `--v1` dispatch): the product exports
  ReportV2 only and points a ReportV1 caller at the frozen script.
- `scenarios/r9`…`r15`, `scenarios/shared/evidence.ts` and the TypeScript differentials that loaded them
  (`r9-r13-pack-differential`, `r14-r15-pack-migration`, `r14-r15-pack-authoring`). The authoring-time
  replay is recorded as a dropped invariant in `docs/evidence/C/structural-guards-c5.md`.
- The `#36` ESM-cache mechanism itself: there is no dynamic import of a scenario module left in `src/**`.

## [0.1.0] - 2026-11-10

### Added

- Replay unmodified workflow scripts against trusted scenarios with Fake Launch, trace and invariant evidence.
- CLI and Codemode surfaces, sanitized evidence export and vendored-kernel provenance guards.
