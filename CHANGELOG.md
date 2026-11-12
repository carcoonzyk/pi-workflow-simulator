# Changelog

本仓库遵循 [Keep a Changelog](https://keepachangelog.com/) 格式；
版本号通过手动编辑此处 + 打 tag 发布（单包仓库，不引入 changesets）。

## [Unreleased]

### Added

- Align the existing simulator with pi-ts-toolkit without replacing its contracts, kernel, scenarios or evidence.
- Build the real extension to dist while retaining the native TypeScript node:test suite and public contracts.
- Add build/check/test/check:deep gates, the standard toolkit loading guard and CI on Node 24.
- `scripts/legacy/sanitize-report-v1.mjs`: the frozen ReportV1 export, offline and unpackaged, with a
  byte-identical golden fixture (`test/fixtures/legacy-sanitize/`).
- `test/scenario/catalog-corpus-replay.test.ts`: every published carrier case re-runs and must land on
  its own declared verdict and failure set — the JSON-only replacement for the retired TypeScript differentials.
- Named refusals: `scenario.unsupported-format` (issue code `unsupported-format`) with the actual suffix in
  the message, exit 2, no read and no launch.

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
