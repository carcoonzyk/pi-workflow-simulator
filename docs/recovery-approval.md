# Isolation and human approval for real recovery scenarios (v0.1)

**Conclusion first**: a `PASS` from the simulator is not an execution authorisation. A real
recovery experiment needs an **isolated environment** plus a **one-signature-per-run human
approval**; this repository currently has **no** real recovery implementation and does not
plan to add one in v0.1, so this page states "what must hold before anyone touches a real
environment", not a user manual.

Related decisions: design #7 §5 (evidence retention and sharing), §6 (the incident-to-
scenario loop), planning §7 item 5 ("a real recovery scenario must have a separate
isolation plan and explicit human approval, and may not be triggered automatically by a
simulation PASS"), and `docs/evidence/B/unsupported.md` §3 (cross-process recovery and real
fact adapters are left for later).

## 1. The default is not to touch a real environment: a structural fact the machine guards

This is not a convention that says "we do not dispatch"; it is **the absence of a dispatch
channel in the code**, checked continuously by a structural guard in `npm test`:

- `test/guards/no-real-dispatch.test.ts` uses `scanAuthoredSources()` from
  `test/guards/dispatch-scanner.ts` to parse every file under `src/` that Node can load
  directly (`SCANNED_EXTENSIONS = .ts .mts .cts .js .mjs .cjs` in `test/guards/ast.ts`, plus
  the vendored region declared by the manifest); any of the following is a failure:
  - module specifier: `child-process` (`node:child_process`), `http-client`
    (`node:http|https|net|dgram|tls`), `host-extension` (`@earendil-works/*`),
    `upstream-package` (`pi-subagents`), `dispatch-enabler` (`node:module`, `node:vm`);
  - network primitives: bare `fetch(...)`, `new WebSocket(...)`, and
    `fetch/WebSocket/XMLHttpRequest/EventSource` reached through
    `globalThis/window/global/self`, plus `process.getBuiltinModule(...)`;
  - **an unparseable file or a statically undecidable specifier is also a finding** (fail
    closed, never skipped).
- `bin/pi-workflow-simulator.mjs` is checked by `test/cli/launcher.test.ts` with the same
  scanner (also zero findings).
- Therefore `src/cli/sanitize.ts` (the shareable export) lives in the same domain too: it
  only reads files and writes two export files; no network, no ticket writes. That is not a
  self-description; it is the guard above.

Conclusion: **the simulator itself cannot perform a real recovery**. Real recovery can only
happen in a controlled environment outside this repository, hosted by a human, following
the isolation and approval process below.

## 2. Isolation requirements (the minimum configuration for every experiment)

| Requirement | How | Why |
| --- | --- | --- |
| Separate worktree / isolated directory | Experiment root `/mnt/tmp/recovery/<date>-<run-slug>/`; do not reuse an existing worktree of the investigated repository; do not reuse this repository's `artifacts/` | Experiment output must not be mixed with the investigated repository or the simulation evidence (the project forbids `/tmp`) |
| Read-only source repository | A frozen copy or read-only mount; during the experiment **do not modify, do not `git pull`, do not `reset`, do not rebuild** the investigated script and its artifacts | The incident script is evidence; rewriting it in place destroys "what actually happened" |
| Separate run id / run directory | A new run id per experiment, output written only to this run's directory; never overwrite the previous one (same rule on the simulator side: `src/report/write.ts` refuses to overwrite existing artifacts) | One approval = one execution = one piece of evidence |
| Separate HOME and minimal environment | Start with a whitelisted environment, e.g. `env -i PATH=/usr/bin:/bin HOME=<isolated home> ...` (the same method as `docs/evidence/B/reproduce.sh`) | Prevents reading the developer's `~/.pi`, personal configuration or caches, so "an environment coincidence" is not mistaken for a fact |
| No production credentials | The experiment environment injects no production token or secret; shared material goes through `sanitize` and follows the retention list in `removed-fields.md` | Incident submissions must not carry credentials (design #7 §5) |
| No automatic rerun | Stop and record on failure; a retry is a new experiment (new run id, new approval) | An automatic rerun washes away "why this attempt failed" |
| No automatic submission | A human updates the ticket; neither the simulator nor `sanitize` creates tickets or comments | Design #7 §5, global `~/.pi/agent/APPEND_SYSTEM.md` §6 |

## 3. Explicit human approval process

An approval is **one human signature** - not a tool call, not a model judgement, and
certainly not a simulation verdict. The recommended five-step record (copyable straight
into a ticket comment):

1. **P1 Request**: which invariant is being verified, why the existing simulation evidence
   is insufficient, what the smallest expected side effect is, and how a failure is rolled
   back. State "this is not an authorisation request; purpose first".
2. **P2 Isolation evidence**: the absolute path of the isolated root, how the read-only
   source repository is proven, this run's id, the environment whitelist, and **the complete
   command line to be executed** (with every absolute path).
3. **P3 Approval**: the approver (a real account, not a model) authorises this one
   execution within an explicit time window; the authorisation states "this one command,
   this one time".
4. **P4 Execution**: run only the approved command; record start/end time, stdout, stderr
   and exit code; no concurrency, no ad-hoc parameter changes, no script edits.
5. **P5 Archive and write-back**: artifact paths, report path, conclusion, and the mutual
   cross-reference with the corresponding simulation scenario; a human performs the ticket
   write-back.

Approval record template:

```yaml
approved_by: <account>
approved_at: <ISO8601>
scope: one-run                      # one-shot; not reusable for the next run
command: <complete command line, with absolute paths>
isolated_root: /mnt/tmp/recovery/<slug>
source_readonly: <frozen copy path / read-only mount description>
run_id: <this experiment's id>
expected_effect: <smallest expected side effect + how to stop if exceeded>
rollback: <rollback steps>
evidence: <stdout/stderr/exit code/artifact paths>
```

## 4. Why a "simulation PASS" is never an approval

Three layers; if any one of them does not hold, there is no authorisation:

1. **Semantic layer**: `verdict` is only a conclusion about in-scenario invariants (the
   Simulation Verdict in `CONTEXT.md`), and `expectation` is only "does this reproduction
   match what was expected". Neither is a fact about the outside world.
2. **Mechanism layer**: the simulator injects a Fake Launch; `runs.host` / `runs.status` /
   `runs.steer` / `mission state` / cross-process recovery are all unmodelled and touching
   them yields `UNSUPPORTED`; without a read-only fact adapter, real Git/ticket/file
   verification can only land in `runs.host` and is likewise `UNSUPPORTED`
   (`test/scenarios/unsupported/real-facts.ts`, evidence `docs/evidence/B/unsupported.md`
   §1; #66 moved that fixture tree wholesale into test territory, see
   `docs/evidence/C/hard-cutover.md` §2). In other words: what PASS can prove **excludes**
   "what would happen in a real environment".
3. **Structural layer**: there is no real dispatch channel anywhere under `src/**` (the
   guard in §1), so a simulation does not even have the ability to "execute on the side".
   Any design of "automatically execute for real after PASS" would first have to overturn
   that guard, which is itself a design review, not a configuration switch.

Actionable corollaries:

- Automation must **not** map `outcomeCategory === "expectation-matched"`,
  `exitCode === 0` or `verdict === "PASS"` to "approved for execution". That is the literal
  wording of design #7 §4: "PASS only represents in-scenario invariants and does not
  authorise real execution".
- Conversely, a simulation `VIOLATION` does not authorise "automatic repair" or "rerun the
  real workflow" either: it is evidence that the defect still exists.
- An approval may only be recorded in the approval record (§3 template), and is valid only
  for that one command and that one run.

## 5. Relationship to tickets

1. A real incident first enters the **owning project's** ticket (manually), keeping the
   original script, args, run identifier and event evidence.
2. Whether to normalise it into a simulator scenario is evaluated centrally by the
   `pi-workflow-simulator` project; not every real failure becomes a feature.
3. Once a scenario exists, a human writes back to the source incident: scenario path,
   target digest, report path, the precisely failing check, and the fixed-version result.
4. Evidence from a real recovery experiment is **not merged** into the simulator report:
   the two sides cross-reference by path and are each independently reviewable.

## 6. Current implementation gaps (explicitly parked, not closed in v0.1)

- Cross-process real session recovery (real runId / receipt file / keyed receipt lookup):
  `UNSUPPORTED`; a simulation can only prove "the workflow requested recovery and which
  results it retained".
- R7 real-anchor verification (real Git commits, ticket versions, file facts): there is no
  read-only adapter, so it is always `UNSUPPORTED`.
- Real sub-agent / model / tool / worktree / host command: never executed because of a
  simulation.

When these capabilities are needed, open a separate design ticket (R7); do not implement
them opportunistically in v0.1 construction.
