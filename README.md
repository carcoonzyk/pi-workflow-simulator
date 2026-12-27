# pi-workflow-simulator

**Replay unmodified workflow scripts against trusted incident scenarios and judge their named invariants.**

**English** · [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Node.js ≥ 24](https://img.shields.io/badge/node-%E2%89%A524-339933.svg)](package.json)

## What it is

pi-workflow-simulator replays an **unmodified** pi-subagents workflow script against a
trusted incident scenario: the scenario declares external child results and control steps,
the simulator injects them through a Fake Launch, and named in-scenario invariants are
judged from the event evidence. It never dispatches a real sub-agent, model, tool or
worktree, and never opens a network connection. A scenario is a pure-data JSON document;
every run consumes the bytes on disk as an immutable snapshot and writes a ReportV2 with
the scenario identity, call trace and verdicts. `PASS` proves only the invariants that
scenario names; it never authorises real execution.

## Quick start

```bash
# validate a catalog scenario without running it
pi-workflow-simulator validate --catalog-id round-loop-gating/loop--stall --cwd /absolute/project --json

# replay it and judge the scenario's invariants
pi-workflow-simulator run --catalog-id round-loop-gating/loop--stall --cwd /absolute/project --json
```

`--cwd` is always explicit: it names the project directory that carries `.pi/agents`, and
it never falls back to the shell's current directory. The same pipeline is available as
the Codemode tools `validate_workflow_scenario` and `simulate_workflow`, and over a
scenario file with `pi-workflow-simulator validate /absolute/scenario.scenario.json --cwd /absolute/project`.

## Verdicts and exit codes

| Verdict | Meaning |
| --- | --- |
| `PASS` | every named invariant held |
| `VIOLATION` | at least one named invariant failed |
| `SIMULATION_ERROR` | the scenario, schedule or runner produced no trustworthy evidence |
| `UNSUPPORTED` | the script reached a runtime capability the simulator does not model |

| Exit code | Outcome category | Meaning |
| --- | --- | --- |
| 0 | `expectation-matched` | the run finished and matched the scenario's expectation |
| 1 | `expectation-unmatched` | the run finished and differed from the expectation; still a successful simulation |
| 2 | `usage-error`, `preflight-refused` | nothing ran: the call is invalid or preflight refused it by name |
| 3 | `unsupported` | the run hit an unmodelled capability; `UNSUPPORTED` is a verdict, not a failure |
| 4 | `simulation-error`, `report-failed` | no trustworthy evidence: the runner failed or the report could not be written |

Exit codes 2 and 4 are tool errors (`isError: true`); 0, 1 and 3 are successful tool calls.
A `VIOLATION` is a result, not a tool failure.

## Documentation

- [docs/USAGE.md](docs/USAGE.md) — scenario shape, entry points, report layout, sanitize,
  the authoring guide and the repository tree.
- [docs/tool-contract.md](docs/tool-contract.md) — the output and error contract of the
  two Codemode leaves.
- [docs/decisions/](docs/decisions/) — architecture decisions (vendoring, export surface).
- [CONTEXT.md](CONTEXT.md) — the domain vocabulary every page uses.

## Hard boundaries

- No real dispatch and no network: the source is scanned for child-process, network and
  host-extension primitives, and any finding fails the gate.
- No silent degradation: an unmodelled capability becomes `UNSUPPORTED` with
  `{ feature, operation, reason }`.
- PASS only proves the scenario's invariants; it never authorises real execution and never
  substitutes for review.
- Vendored upstream bytes are never edited; see [docs/vendor-manifest.md](docs/vendor-manifest.md).
- Sharing is explicit: `pi-workflow-simulator sanitize` produces the shareable copy and
  lists every removed field.

## License

MIT — see [LICENSE](LICENSE).
