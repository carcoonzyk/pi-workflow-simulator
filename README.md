# pi-workflow-simulator

Replays **unmodified** pi-subagents workflow scripts against trusted incident
scenarios, injects external child results through a Fake Launch, and judges named
in-scenario invariants from event evidence. It never dispatches a real
sub-agent, model, tool or worktree.

Design source of truth: OneDev map `pi-workflow-simulator#1` and its decisions
`#3` (scenario contract), `#4` (runtime fidelity), `#6` (invariants),
`#7` (integration and delivery). Vocabulary lives in [CONTEXT.md](CONTEXT.md).

## Usage

Start here: **[docs/USAGE.md](docs/USAGE.md)** — scenario shape, the two entry
points, the four verdicts, the exit-code table, the UNSUPPORTED boundary and the
report directory.

```bash
pi-workflow-simulator run /absolute/scenario.ts --cwd /absolute/project [--json]
pi-workflow-simulator sanitize /absolute/.../report.json --out /absolute/shared-copy
pi-workflow-simulator --help
```

From Codemode the same pipeline is available on demand as `simulate_workflow`
(`searchTools` / `describeTool`, `exposure: "codemode"`). `sanitize` is the only
way to produce a shareable copy: explicit, offline, and its `removed-fields.md`
lists every removed field.

Real recovery of a live workflow is a separate, human-approved activity:
[docs/recovery-approval.md](docs/recovery-approval.md).

## Status

Landed: **A0** (`pi-workflow-simulator#11`) — shared contracts, vendor manifest,
project baseline and guard tests.

Not implemented yet, by design:

| Lane | Scope | State |
| --- | --- | --- |
| A1 `#13` | vendored kernel (`runWorkflowScript`, Fake Launch injection) | not started |
| A2 `#12` | read-only agent discovery, name resolution, spawn budget | not started |
| A3 `#14` | preflight, two-leg differential verification | not started; `buildPreflight()` throws `NotImplementedError` |
| B `#8` | scenario loading, result table, controls, trace, checks, report, CLI | not started |

`src/vendor/pi-subagents/**` is still empty: nothing is vendored until A1, and the
manifest/completeness guard reconciles whatever A1 lands.

## Layout

```text
src/contracts/      public types + pure validators (the only contract source)
src/vendor/         vendor manifest tooling and, later, the verbatim upstream tree
src/preflight/      preflight boundary; A0 ships a refusing stub only
test/contracts/     contract validators: preflight shape, report schema
test/guards/        no-real-dispatch scan, vendor-manifest completeness
docs/               vendor provenance and ADRs
```

## Commands

```bash
npm install          # runtime dep: acorn@8.18.0; dev: typescript, @types/node
npm test             # node:test, native TypeScript type stripping
npm run typecheck    # tsc --noEmit, strict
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
