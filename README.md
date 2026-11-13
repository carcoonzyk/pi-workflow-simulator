# pi-workflow-simulator

Replays **unmodified** pi-subagents workflow scripts against trusted incident
scenarios, injects external child results through a Fake Launch, and judges named
in-scenario invariants from event evidence. It never dispatches a real
sub-agent, model, tool or worktree.

Design source of truth: OneDev map `pi-workflow-simulator#1` and its decisions
`#3` (scenario contract), `#4` (runtime fidelity), `#6` (invariants),
`#7` (integration and delivery); the JSON rule architecture is map
`pi-workflow-simulator#37`. Vocabulary lives in [CONTEXT.md](CONTEXT.md).

## Usage

Start here: **[docs/USAGE.md](docs/USAGE.md)** — scenario shape, the entry
points, the four verdicts, the exit-code table, the UNSUPPORTED boundary, the
report directory and the draft → catalog authoring guide.

```bash
# two commands that run as-is from a checkout; /absolute/project is any project
# directory that carries .pi/agents (agent discovery never falls back to the shell cwd)
pi-workflow-simulator validate --catalog-id round-loop-gating/loop--stall --cwd /absolute/project --json
pi-workflow-simulator run --catalog-id round-loop-gating/loop --case stall --cwd /absolute/project --json

# the same grammar over a file, the shareable export, and the help screen
pi-workflow-simulator validate /absolute/scenario.scenario.json --cwd /absolute/project [--json]
pi-workflow-simulator run /absolute/scenario.scenario.json --cwd /absolute/project [--json]
pi-workflow-simulator sanitize /absolute/.../report.json --out /absolute/shared-copy
pi-workflow-simulator --help
```

From Codemode the same pipeline is available on demand as `simulate_workflow` and
`validate_workflow_scenario` (`searchTools` / `describeTool`, `exposure: "codemode"`).
`sanitize` is the only way to produce a shareable copy: explicit, offline, and its
`removed-fields.md` lists every removed field.

Publishing a scenario into the released catalog is two repository commands:

```bash
npm run catalog:index   # rebuild scenarios/catalog/catalog.index.json from the bytes on disk
npm run catalog:check   # verify the committed index against those bytes (exit 1 = named refusal)
```

Real recovery of a live workflow is a separate, human-approved activity:
[docs/recovery-approval.md](docs/recovery-approval.md).

## What is in the tree

The lane ledger and the decisions behind it live on OneDev map
`pi-workflow-simulator#37`; this file only describes what the code does today.

- JSON v2 scenario and pack loading with two validation profiles
  (`src/scenario/json/`), a versioned pure-predicate registry
  (`src/predicates/`), and case selection plus compilation
  (`src/scenario/compile/`).
- One simulation pipeline behind every entry point — CLI `run`/`validate` and the
  Codemode tools — writing ReportV2 (`src/report/v2/`). The hard cutover landed
  (`pi-workflow-simulator#68`): the `.ts`/`.js`/`.mjs` module loader, its
  `defineScenario` shape check, the ReportV1 production entry and the R9-R15
  TypeScript legs are **deleted**, so a non-JSON input is an exit-2 refusal named
  `scenario.unsupported-format` rather than a fallback path. Old ReportV1 evidence is
  exported by the frozen, unpackaged `scripts/legacy/sanitize-report-v1.mjs`.
- The author-side draft writer (`src/drafts/`): atomic replace, content-sha
  revisions and a closed vocabulary of refusals.
- The published catalog (`src/catalog/`): `catalogId` resolution, one index row
  per carrier case, and the build-time index gate (`npm run catalog:check`).
- `scenarios/` is exactly `catalog/`, `drafts/` and `candidates/` (`#66` D0): the corpus,
  nothing else. The TypeScript fixture tree the e2e suites import lives in
  `test/scenarios/**`, where those suites are, and a guard pins both facts
  (`test/guards/scenarios-layout.test.ts`). `scenarios/drafts/` and
  `scenarios/candidates/` say in their own READMEs why they never ship.
- `src/vendor/pi-subagents/**` is a byte-identical vendored kernel measured by
  `test/vendor/vendor-provenance.test.ts`; see [docs/vendor-manifest.md](docs/vendor-manifest.md).

`scenarios/catalog/` ships 107 documents in 11 families. The index gate is total: a
published document with no verifying index is a refusal, so a document cannot land
unaddressable. The R9-R13 carriers (`round-loop-gating`, `governed-lane-barrier`) were
migrated by pi-workflow-simulator#67; each one carries a mutation witness under
`witnesses/` and a real rerun receipt under `teeth/`, and each carrier records its
authoring digest in `provenance/`.

## Layout

```text
src/cli/            run / validate / sanitize: thin adapters over one pipeline
src/extension/      pi extension: simulate_workflow, validate_workflow_scenario
src/scenario/       byte snapshot, strict validation, predicate compilation, runner
src/catalog/        catalogId resolution, catalog.index.json build/verify + commands
src/drafts/         author-side draft writer: atomic replace + content-sha revisions
src/report/         ReportV2 builders/layout/sanitize (V1 builders are contract fixtures, no producer)
src/kernel/         Fake Launch injection and the event trace
src/preflight/      scenario, target and digest preflight
scripts/            gate helpers (format, markdown links, gate:repeat); scripts/legacy/ is repo-only
scenarios/          the corpus: catalog/ (released), drafts/ (author-side), candidates/ (review)
test/               node:test suites, one directory per area; test/scenarios/ is the e2e fixture tree
docs/               usage, decisions, vendor provenance, evidence archive
```

## Commands

```bash
npm ci                 # reproducible install from the pinned lockfile
npm run build          # tsc -p tsconfig.build.json -> dist/
npm test               # node:test over .ts (Node 24 type stripping) + vitest toolkit guard
npm run typecheck      # tsc -p tsconfig.json && tsc -p tsconfig.strict.json
npm run gate           # build + check + test + check:deep (knip, circular deps)
npm run check:exports  # export-surface guard: dual knip census + reviewed ledger ratchet
npm run gate:repeat    # run the whole gate N times (default 3) and require one outcome
npm run catalog:index  # write scenarios/catalog/catalog.index.json from the bytes on disk
npm run catalog:check  # verify the committed index (exit 1 = named refusal, 2 = usage)
```

Toolchain facts measured in this repository, not remembered: Node **v24.18.0**
runs `.ts` files directly, `acorn` is pinned to **8.18.0** (the version
pi-subagents locks), and `package-lock.json` pins resolved tarball URLs so
`npm install` is reproducible even when a local registry mirror cannot serve
scoped-package metadata.

## Hard boundaries

- No real dispatch: `test/guards/no-real-dispatch.test.ts` runs an AST scan
  (`acorn` over Node-type-stripped sources) of every Node-loadable file under
  `src/` — `.ts .mts .cts .js .mjs .cjs`, vendored tree excluded — and rejects
  `node:child_process`, `node:http(s)/net/tls/dgram`, `@earendil-works/*`,
  `pi-subagents` specifiers, the `node:module`/`node:vm` and `eval`/`Function`
  enablers, and network primitives reached by import, `fetch`,
  `process.getBuiltinModule` or a global object (`globalThis["fetch"]`).
  Multi-line imports, computed and runtime-only specifiers are covered; an
  unparseable file or an unauditable specifier is a finding, never a pass.
- Provenance: `npm test` gates the repository root in both directions *and* on the
  recorded digests, so copied bytes with a stale digest fail the gate.
- No silent degradation: an unmodelled runtime capability becomes
  `UNSUPPORTED` with `{ feature, operation, reason }`; it is never a silent
  success or a plain script failure.
- PASS only proves the scenario's invariants. It never authorises real
  execution, and it never substitutes for review or acceptance.
- Upstream bytes are never edited: see [docs/vendor-manifest.md](docs/vendor-manifest.md)
  and [ADR-001](docs/decisions/ADR-001-vendoring.md).
- Unused `exports`/`types` are governed, not tolerated: `npm run check:exports` runs
  both scan profiles, classifies every finding against the reviewed ledger in
  [`config/export-surface/`](config/export-surface/README.md), and refuses an
  unaudited new export by name. The long-term rationale is
  [ADR-002](docs/decisions/ADR-002-export-surface-governance.md).
