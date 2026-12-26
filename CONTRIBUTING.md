# Contributing to pi-workflow-simulator

Thanks for your interest in the project. This page describes the ground rules, the
development loop and the pull-request expectations.

## Ground rules

- **License.** The project is MIT licensed (see [LICENSE](LICENSE)). By submitting a
  pull request you agree that your contribution is licensed under the same terms.
- **Hard boundaries.** The simulator never dispatches a real sub-agent, model, tool or
  worktree, and never opens a network connection. The boundaries section of
  [README.md](README.md) names the guards that enforce this; a change that weakens one of
  them is rejected.
- **Vendored bytes are read-only.** `src/vendor/pi-subagents/**` is a byte-identical copy
  of the upstream kernel. Do not edit it; see [docs/vendor-manifest.md](docs/vendor-manifest.md)
  and [ADR-001](docs/decisions/ADR-001-vendoring.md).
- **Language.** Documentation is written in English. `README.md` is the source of truth and
  `README.zh-CN.md` mirrors it section by section: change both in the same pull request.
  Domain terms are defined in [CONTEXT.md](CONTEXT.md).

## Development environment

- Node.js **24** or newer (the test suite runs `.ts` files through Node's built-in type
  stripping).
- npm, using the committed lockfile.

```bash
npm ci
npm run gate      # build + check + check:surface + test + check:deep
```

The parts of the gate can be run on their own:

```bash
npm run build          # tsc -p tsconfig.build.json -> dist/
npm run check          # format, typecheck, markdown links
npm run check:surface  # tool-surface lint
npm test               # node:test over .ts + the vitest toolkit guard
npm run check:deep     # export surface, knip, circular dependencies
```

## Pull requests

- Keep `npm run gate` green. Continuous integration runs the same parts as parallel
  jobs; a red job is a red pull request.
- One change per pull request, described in terms of the behaviour it changes.
- New catalog scenarios are promoted through `scenarios/candidates/` and must carry
  `meta.source`, `teeth` and `reviewRef`; the authoring guide is section 12 of
  [docs/USAGE.md](docs/USAGE.md).
- Do not commit simulation run output. `.pi/artifacts/` and `artifacts/runs/` are
  ignored on purpose.

## Reporting

- Bugs and feature requests: open an issue on the GitHub repository.
- Security problems: do not open a public issue; follow [SECURITY.md](SECURITY.md).

## Review

A pull request is merged once the gate is green and a reviewer has read the change. A
passing scenario proves only the invariants that scenario names; it never authorises
real execution.
