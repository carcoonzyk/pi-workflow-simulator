# Changelog

本仓库遵循 [Keep a Changelog](https://keepachangelog.com/) 格式；
版本号通过手动编辑此处 + 打 tag 发布（单包仓库，不引入 changesets）。

## [Unreleased]

### Added

- Align the existing simulator with pi-ts-toolkit without replacing its contracts, kernel, scenarios or evidence.
- Build the real extension to dist while retaining the native TypeScript node:test suite and public contracts.
- Add build/check/test/check:deep gates, the standard toolkit loading guard and CI on Node 24.

## [0.1.0] - 2026-11-10

### Added

- Replay unmodified workflow scripts against trusted scenarios with Fake Launch, trace and invariant evidence.
- CLI and Codemode surfaces, sanitized evidence export and vendored-kernel provenance guards.
