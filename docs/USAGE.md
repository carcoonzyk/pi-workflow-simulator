# Usage (v0.1)

In one sentence: **take the same unmodified workflow script plus one scenario result table, replace the real sub-agent's external results, and judge the in-scenario invariants.** It dispatches no real sub-agent, model, tool or worktree, does not modify the workflow, and does not upload or create tickets.

Every statement here corresponds to repository source; there are no slogans. Every "should" requirement is anchored to a file: `src/cli/index.ts` (CLI), `src/extension/tool.ts` (Codemode tools), `src/report/*` (report and exit codes), `src/scenario/*` (judging), `src/kernel/*` (runtime boundary).

## 1. Two entry points, one pipeline

Both entry points are thin adapters sharing `simulateJson()` in `src/cli/json-simulation.ts`: one scenario has only one run pipeline, so "same scenario, same verdict" is a structural fact, not a convention.

```bash
# process entry (bin/pi-workflow-simulator.mjs -> src/cli/index.ts:main)
pi-workflow-simulator run --catalog-id round-loop-gating/loop--clean-pass --cwd /abs/project
pi-workflow-simulator validate scenarios/catalog/round-loop-gating/loop.pack.json --case stall
```

> **The hard cutover has landed (pi-workflow-simulator#68)**: the v0.1 `.ts` scenario modules
> (`scenarios/rN/*.ts`) and `scenarios/shared` have been deleted from the repository, and
> the module loader, the ReportV1 production entry and the ESM cache defect (#36)
> disappeared with them. The current deliverable is **only** JSON v2 carriers (§10):
> `.ts`/`.js`/`.mjs`/`.yaml` inputs always exit 2 with the named
> `scenario.unsupported-format`, and are not read, loaded or run.
> Exporting old ReportV1 reports remains a repository-only read-only script,
> `scripts/legacy/sanitize-report-v1.mjs` (§7), which does not enter the release package.

```js
// Codemode entry: discovered on demand, not resident in the model tool surface (exposure = "codemode")
const [match] = await searchTools({ query: "simulate workflow" });
await describeTool({ name: match.name });          // simulate_workflow
const result = await tools.simulate_workflow({ catalogId: "round-loop-gating/loop--clean-pass" });
result.outcomeCategory;   // "expectation-matched" | ... ; do not parse natural language
result.artifacts;         // { reportPath, tracePath, summaryPath } or null
```

The Codemode tools **do not accept** a validation restatement such as `validation` (there is no such field in the parameter schema of `src/extension/tool.ts`): preflight runs inside the pipeline, and the caller cannot slip in a "validation passed" declaration.

## 2. 场景形状（TS 模块形态 = 已删除） — Scenario shape (TS module form = deleted)

> **Deleted**: this section describes the v0.1 TS scenario module (which default-exported a
> `ScenarioDefinition`). The module loader, the `defineScenario` shape check and the R9-R15
> TS directories were deleted in pi-workflow-simulator#68, and the production deliverable is
> the JSON v2 carrier of §10; the code below only serves to read historical reports and the
> differential records in `docs/evidence/C`. Do not write new scenarios against it - writing
> a `.ts` scenario today yields an exit-2 `scenario.unsupported-format`.

A historical TS scenario used to be a module that **default-exported** a definition (`ScenarioDefinition` in `src/contracts/scenario.ts`):

```ts
// Historical code, no longer runnable: defineScenario was deleted with the module loader.
// The current equivalent is a .scenario.json document, see §10 and schemas/v2/*.schema.json.
import { defineScenario } from "../src/preflight/index.ts";

export default defineScenario({
  context: { cwd: "/abs/project" },      // optional: this run's cwd (omit and the CLI --cwd is required)
  target: { path: "targets/ok-false.js", sha256: "<64 lowercase hex chars>" },
  args: { ticket: 104 },                 // raw args passed to the original script, recorded verbatim
  results: [                             // result table: matches the actual Fake Launch, not source-level runs.run calls
    { when: { key: "lane-a" }, return: { ok: false, error: "child reported a business failure" } },
    { when: { key: "lane-b", occurrence: 2 }, throw: { name: "Error", message: "boom" } },
  ],
  controls: [                            // optional: event-driven completion/timeout/stop, no real wall-clock wait
    { afterStarted: ["lane-a"], resolve: "lane-a" },
    { afterStarted: ["lane-a"], timeout: true },
  ],
  checks: {                              // in-scenario invariants: throwing means failed; read evidence, never control the runtime
    delivered: (context) => {
      if (context.result.value?.delivered === undefined) throw new Error("worker delivery missing");
    },
  },
  expect: { verdict: "PASS", failedChecks: [] },   // reproduction expectation, compared separately from the actual verdict
});
```

Key points, each matching an implementation:

| Fact | Evidence |
| --- | --- |
| ~~The module path had to be **absolute** with a `.ts/.js/.mjs` extension~~ -> current: **only** `.scenario.json`/`.pack.json` are read; any other suffix exits 2 with `scenario.unsupported-format` | `src/cli/source-kind.ts` |
| `target.path`: a draft may be absolute or package-root relative; a catalog may reference only assets under `scenarios/catalog/` | `src/scenario/compile/path.ts` |
| `target.sha256` is the digest of the bytes on disk; change the script content and it is a different target | `src/preflight/target.ts` `readTarget` |
| A malformed scenario is an exit 2 with a located `code/pointer`, not a simulation (the V1 `defineScenario` went with the loader; the A1 schema handles it today) | `schemas/v2/*.schema.json`, `src/scenario/json/schema.ts` |
| The `when` of `results` matches the **actual Fake Launch**; kernel reuse of the same key and parameter fingerprint consumes no new entry | `src/scenario/table.ts`, `src/kernel/*`; design #4 §2 |
| `return` and `throw` are mutually exclusive and order has no meaning; `fault.kind` is only a scenario index label | `src/contracts/scenario.ts` `ResultEntry` |
| `checks` receives read-only evidence `{ result, calls }` and cannot change the runtime | `src/contracts/scenario.ts` `CheckContext` |

Ready-made examples: `scenarios/catalog/round-loop-gating/*` (R9: machine declaration blocks / round carrying / circuit breaking), `scenarios/catalog/governed-lane-barrier/*` (R10-R13: serial barrier / bounded repair rounds / dispatch shape), and the other eight families under `scenarios/catalog/**` (R1-R8, rendered one by one in `docs/incidents/`). The historical TS modules (`scenarios/r9..r15`, `scenarios/shared/evidence.ts`) are deleted; the four-axis differential results they carried remain as frozen evidence in `docs/evidence/C/r14-r15-migration.md` §2, and the current behaviour is guarded by case-by-case replay in `test/scenario/catalog-corpus-replay.test.ts`.

## 3. CLI and exit codes

```bash
pi-workflow-simulator validate <absolute .scenario.json|.pack.json> [--case <case>] [--json]
pi-workflow-simulator validate --catalog-id <family>/<name|carrier--case> [--json]
pi-workflow-simulator run <absolute .scenario.json|.pack.json> [--case <case>] [--cwd <absolute dir>] [--json]
pi-workflow-simulator run --catalog-id <family>/<name|carrier--case> [--cwd <absolute dir>] [--json]
pi-workflow-simulator sanitize <absolute report.json> --out <absolute dir>     # see §7
pi-workflow-simulator --help
```

- **`--cwd` never takes the shell's current directory**: without `--cwd` the scenario's own
  `context.cwd` is used; with neither, exit 2. The reason is in the file header of
  `src/cli/index.ts`: otherwise `agentsDigest` would depend on which directory the caller
  happens to stand in.
- `--json` prints a structured outcome (`outcomeCategory`/`exitCode`/`verdict`/paths...)
  instead of a human-readable summary.
- Exit codes and `outcomeCategory` are the same table (`CATEGORY_EXIT_CODES` in
  `src/report/outcome.ts`):

| Exit code | outcomeCategory | Meaning | Report? |
| --- | --- | --- | --- |
| 0 | `expectation-matched` | The run finished and **exactly** matched `expect` (a defect-version run expected to reproduce VIOLATION also exits 0) | yes |
| 1 | `expectation-unmatched` | The run finished, but the verdict or the failed-check set did not match `expect` | yes |
| 2 | `usage-error` / `preflight-refused` | The command line is wrong, or the scenario/agent/args/source/digest preflight failed: **the simulation never started** | no |
| 3 | `unsupported` | The run reached an unmodelled capability | yes |
| 4 | `simulation-error` / `report-failed` | Runner fault, or the report could not be written/read back (**even when the verdict is PASS**) | no (on write failure) |

The Codemode side receives the equivalent `outcomeCategory` and needs no exit-code parsing; and `isError` is true only for exit codes 2/4 - a VIOLATION is a **successfully completed** simulation and is not treated as a tool fault (`runTool` in `src/extension/tool.ts`).

## 4. The four-state verdict != execution outcome != reproduction expectation

The three axes are independent and appear as three fields in the report; none may stand in for another:

| Axis | Values | Decided by |
| --- | --- | --- |
| `execution.outcome` | `completed` / `rejected` / `unsupported` / `simulation-error` | how the target script ended this time |
| `verdict` | `PASS` / `VIOLATION` / `SIMULATION_ERROR` / `UNSUPPORTED` | the scenario `checks` conclusion (including precedence folding) |
| `expectation.matched` | true / false | whether the actual verdict plus failed-check set equals `expect` |

Therefore:

- A target returning `{ ok: false }`, throwing, or being timed out/stopped by `controls`
  **does not automatically equal VIOLATION**; a scenario that specifically verifies error
  recovery can still judge PASS when the target rejects (`test/scenarios/outcomes/throws.ts`,
  `timeout.ts`, `ok-false.ts`, with assertions in `test/e2e/outcomes.test.ts`; #66 moved that
  fixture tree wholesale from `scenarios/e2e/**` into test territory, bytes unchanged, see
  `docs/evidence/C/hard-cutover.md` §2).
- `SIMULATION_ERROR` is a problem in **scenario data/scheduling/the runner** (unmatched
  call, unconsumed entry, wrong result shape...), not "the workflow has a bug". Precedence
  is fixed by `src/contracts/verdict.ts` and the report validator: any check error forces
  SIMULATION_ERROR, and an UNSUPPORTED execution can never produce PASS/VIOLATION.
- `expectation` is never written into `verdict`: `validateReportV1` refuses to stuff the
  expectation into the verdict (`src/contracts/report-validation.ts`).

## 5. The UNSUPPORTED boundary

Reaching an unmodelled capability -> `UNSUPPORTED` (exit 3) with the triple `{ feature, operation, reason }`; a script swallowing the refusal in its own `try/catch` and writing `PASS` in the return value does not wash it clean (`test/e2e/unsupported.test.ts`).

Not modelled in v0.1 (item by item in `docs/evidence/B/unsupported.md`):

`runs.lanes` / `runs.host` / `runs.status` / `runs.steer` / `mission state` / a script's own `timer.setTimeout` / cross-process real session recovery (keyed receipt) / real Git, ticket and file verification (there is no read-only adapter, so it can only land in `runs.host` and is therefore always UNSUPPORTED).

**Not** on the UNSUPPORTED boundary (do not misreport):

- A call's **own arguments** are rejected by the kernel first
  (`runs.host("ci", { kind: "bogus" })`, `runs.steer("a", "   ")`): the kernel throws its own
  validation error before trace/stub, the real machine throws the same, so this is faithful
  reproduction.
- The simulator's own watchdog stall protection: that is `SIMULATION_ERROR`, not a scenario
  timeout.
- `timeout` / `stop` triggered by scenario `controls`: an ordinary execution fact
  (`rejected`), with the verdict decided by checks.
- Defects in the result table/control data: `SIMULATION_ERROR`.

## 6. Report directory and the three files

The default root is `<cwd>/.pi/artifacts/runs` (reviewable inside the project; `.pi/` is the simulated project's own orchestration carrier directory, and this repository ignores it in `.gitignore`):

```text
.pi/artifacts/runs/<scenario-id>/<target-sha256>/<run-id>/
├── report.json     # machine source of truth: identity, context, call projection, per-check results, verdict, expectation, artifact paths
├── trace.jsonl     # raw kernel event stream: call.opened / call.settled / call.reused / emit, monotonically increasing seq
└── summary.md      # human-readable summary: verdict, per-check results, launches, control steps, faults, artifact paths
```

- `<scenario-id>` is the scenario filename (sanitized stem), `<target-sha256>` is the digest
  of the simulated bytes, and `<run-id>` looks like `20261110T040102345Z-1a2b3c4d`
  (`src/report/layout.ts`).
- **Paths must point at real files**: after writing, re-read, re-run `validateReportV1`,
  re-count the trace seq, and `stat` the three files; any failure is exit 4, not "probably
  written" (`src/report/write.ts`).
- Overwriting existing artifacts is refused: one run directory holds the evidence of one
  run only.
- `summary.md` **does not copy** `params.task` (the renderer never reads `calls[].params`);
  the negative-control sentinel is in `test/report/summary.test.ts`.
- The `call.opened` event of `trace.jsonl` **carries** `params`, so the raw trace may
  contain `params.task`.

## 7. Sharing and sanitize (explicit call required)

By default **no automatic redaction is performed** (design #7 §5): `report.json` keeps args, `params.task`, events and completion facts, because incidents such as "a retry loses the context" can only be reviewed through this evidence. To show it to someone else, export explicitly:

```bash
# export only a ReportV2 (the current report)
pi-workflow-simulator sanitize /abs/.pi/artifacts/runs/<sourceKind>/<ref>/<sha>/<targetSha>/<run>/report.json --out /abs/shared-copy
# an old ReportV1 report: use the repository-only read-only script; the product CLI refuses it by name and points here
node scripts/legacy/sanitize-report-v1.mjs /abs/old/report.json --out /abs/shared-copy
```

Two files are produced (`src/cli/sanitize/{files,run,v2}.ts`):

| File | Content |
| --- | --- |
| `report.sanitized.json` | The shareable report: `sanitized: true` + `sanitizedReportVersion: 2` + `sourceReportSchemaVersion: 2` + `sourceReportSha256` + `removedFieldCount`; **no** `reportSchemaVersion` |
| `removed-fields.md` | The itemized removal list (field path / policy), stating which fields are **deliberately kept** |

Rules:

- **The product exports only ReportV2** (pi-workflow-simulator#68 §4): a V1 input is an
  exit-2 named refusal, and the message gives the command
  `scripts/legacy/sanitize-report-v1.mjs` directly.
- The removal policy is enumerated: local absolute paths (the whole field is removed) and
  `params.task` (only its length is kept). **No keyword/regex secret guessing.**
- The list and the file are reconciled in both directions: after writing, re-parse and the
  marker set must equal the list item by item; one extra or one missing is exit 4.
- The shareable copy **cannot pass the original identity check**: it has no
  `reportSchemaVersion`, so `validateReportV2` refuses it directly; feeding the shareable
  copy back into `sanitize` is also exit 2 ("not a ReportV2").
  `test/cli/sanitize-v2.test.ts` and `test/cli/sanitize-v2-guard.test.ts` pin both ends.
- The export semantics of the old ReportV1 are frozen in
  `scripts/legacy/sanitize-report-v1.mjs`: it imports only `node:` builtins, its output is
  **byte-identical** to the implementation before deletion (golden fixture
  `test/fixtures/legacy-sanitize/`, really executed and compared by
  `test/cli/legacy-sanitize-script.test.ts`), and `npm pack` does not contain it (`files`
  has no `scripts`).
- `preflight.args`, `calls[].result` and `checks[].message` are **kept verbatim**. If the
  args themselves contain credentials, this shareable copy still must not be sent out -
  that is exactly the price of "no guessing"; see "Kept on purpose" in `removed-fields.md`.
- If an **absolute path** appears in the kept region (for example args carried a
  directory), the export **fails directly** and names that field (exit 4, "the export still
  carries a local absolute path at ..."). This is deliberate fail-closed: decide first
  whether the field belongs in the shareable copy, and **do not** delete a list row or relax
  the policy to get through the gate.
- `trace.jsonl` is not part of the export; to attach the raw trace, review its `params`
  yourself first.
- `sanitize` exit codes: 0 written and read back successfully / 2 refused before writing
  (usage, unreadable, not a ReportV2, a V1 input, refusing to overwrite) / 4 write or
  read-back failure. It opens no network and creates no tickets
  (`test/guards/no-real-dispatch.test.ts` scans `src/**` for network and child-process
  primitives across the whole domain).

## 8. Common misuse

1. **Treating a simulation PASS as a real execution authorisation.** PASS only proves that
   the invariants in this scenario hold; it does not prove the real workflow works, and it
   cannot replace independent review. Real recovery experiments have their own isolation and
   human approval process, see `docs/recovery-approval.md`.
2. **Treating exit 0 as "the workflow is fixed".** A defect-version scenario with
   `expect: VIOLATION` reproducing successfully also exits 0: it says "this defect can
   still be reproduced". To judge whether a fix works, read the fixed-version scenario (a
   separate scenario, a separate report).
3. **Treating a target-script failure as VIOLATION.** See §4: the execution boundary and
   the verdict are two layers. To judge a violation, write a check.
4. **Using relative paths or relying on the shell's current directory.** Scenario paths
   must be absolute; `--cwd` must be given explicitly or declared by the scenario's
   `context.cwd`; it never falls back to `process.cwd()`.
5. **Expecting it to really run once.** It never dispatches a real sub-agent / model / tool
   / worktree / host command; a capability that is not modelled is only UNSUPPORTED, never
   "an empty run that succeeds".
6. **Hand-editing report.json to make it green.** Whether an assertion is relaxed is
   changed in the scenario; the report is evidence, and editing evidence does not change the
   verdict.
7. **Assuming sharing redacts automatically.** It does not. To share, call `sanitize`
   explicitly and accept the kept fields listed in `removed-fields.md`.
8. **Treating `summary.md` as complete evidence.** It does not copy the task or the call
   params; the complete evidence is `report.json` + `trace.jsonl`.

## 9. Gate and further reading

```bash
npm run gate       # build + check + test + check:deep (knip, circular dependencies)
npm test           # node:test (Node 24 native type stripping)
npm run typecheck  # tsc -p tsconfig.json && tsc -p tsconfig.strict.json
npm run catalog:index  # rebuild scenarios/catalog/catalog.index.json (§12.3)
npm run catalog:check  # verify the committed index (§12.4)
npm run gate:repeat    # run the gate N times in a row (default 3); any differing exit code or count is a named non-zero (#70)
```

- Terminology source of truth: `CONTEXT.md`; integration and delivery decisions:
  `pi-workflow-simulator#7`; runtime fidelity boundary: `#4`; verdicts and invariants:
  `#6`.
- Inherited source and license: `docs/vendor-manifest.md`,
  `docs/decisions/ADR-001-vendoring.md`.
- End-to-end evidence (real exit codes, report copies, reproduction scripts):
  `docs/evidence/B/`.
- Isolation and approval for real recovery scenarios: `docs/recovery-approval.md`.

## 10. JSON v2 entry: run / validate / catalogId / case

Routing looks only at the extension (`src/cli/source-kind.ts`), and there are **only two paths; the second one is a refusal**:

| Input | Pipeline | Artifact |
| --- | --- | --- |
| `.scenario.json` / `.pack.json` / `--catalog-id` | `simulateJson` in `src/cli/json-simulation.ts` | ReportV2 (`reportSchemaVersion: 2`) |
| everything else (`.ts`/`.js`/`.mjs`/`.yaml`/no extension/bare `.json`) | not read, not loaded, not run: exit 2 with the named `scenario.unsupported-format`, the message carrying the actual suffix | none |

The module loader (`src/cli/load-scenario.ts`), the `defineScenario` shape check (`src/preflight/scenario-module.ts`) and the ReportV1 production entry (`src/cli/simulation.ts`) have all been deleted: there is no default branch, and therefore no "some suffix sneaked down the legacy path". Guards: `test/guards/no-legacy-scenario-path.test.ts` (no dynamic import, no createRequire, scenarios directory closed) and `test/cli/unsupported-format.test.ts` (one real-process negative control per suffix, four suffixes).

```bash
pi-workflow-simulator validate <absolute .scenario.json> [--cwd <absolute dir>] [--json]
pi-workflow-simulator validate --catalog-id <family>/<name> [--case <case>] [--json]
pi-workflow-simulator run      <absolute .scenario.json> [--cwd <absolute dir>] [--json]
pi-workflow-simulator run      --catalog-id <family>/<name> [--case <case>] [--cwd <absolute dir>] [--json]
```

**The selectors are mutually exclusive**: a positional scenario and `--catalog-id` must be
given exactly one of the two (`readFlags` in `src/cli/args.ts`). Giving both, giving neither, or giving `--catalog-id` twice are all exit-2 named usage errors, with no guessing. The Codemode side has the same rule (`readToolRequest` in `src/extension/request.ts`), so CLI and tools have only one definition of "what counts as a valid call".

### validate's contract (different from run)

The `ValidationOutcome` of `src/report/v2/validation-outcome.ts` has no `verdict`, no `expectationMatched` and no `artifacts`: **validation passing does not equal simulation PASS**, and it cannot even be written down in the type.

| Exit code | status | issues | Meaning |
| --- | --- | --- | --- |
| 0 | `valid` | empty | bytes readable, strict schema/semantics pass, predicates compile, cwd and target digest preflight pass |
| 2 | `invalid` | >= 1 | usage error or scenario refused; each issue carries `code/kind/message/pointer`, with `line/column` when located |
| 4 | `invalid` | empty | **the checker itself failed** (not disguised as an ordinary invalid, and certainly not as PASS) |

This table is machine-checked by `validateValidationOutcome`: the test runs it directly on the same outcome, so the row "exit code 4 with empty issues" is an assertion, not a convention.

### catalogId, case and catalog.index.json

`catalogId` is only for the curated catalog; drafts can still only be addressed by absolute path. **Every index row carries `case`** (contract #43 §2 incrementally amends the three-field form of delivery contract #45 §3): a single scenario has `case=meta.name`, a pack has one row per carrier case with `case=case.name`, and multiple rows share the same `path` and `sha256`.

```text
{
  "indexVersion": 1,
  "contractVersion": 2,
  "scenarios": [
    { "reference": "workflow-closeout/one", "path": "scenarios/catalog/workflow-closeout/one.scenario.json", "sha256": "…", "case": "one" },
    { "reference": "workflow-closeout/carrier", "path": "scenarios/catalog/workflow-closeout/carrier.pack.json", "sha256": "…", "case": "passing" },
    { "reference": "workflow-closeout/carrier", "path": "scenarios/catalog/workflow-closeout/carrier.pack.json", "sha256": "…", "case": "failing" }
  ]
}
```

Constraints and resolution (`src/catalog/*`):

1. `path` must be a package-internal POSIX relative path under `scenarios/catalog/` ending
   in `.scenario.json` or `.pack.json`; the **effective reference** (single scenario:
   `reference`; pack: `packCaseReference(family, carrier, case)`) and `(path, case)` are
   both unique.
2. `catalogId=<family>/<name>` addresses a single scenario;
   `catalogId=<family>/<carrier>--<case>` **embeds the case** and addresses one carrier
   case directly. Selection is implemented in one place, A3's `selectScenarioCase`: - embedded case + explicit `--case` => `duplicate-case-selection` (no override, no silent pick-one); - a pack without a case => `case-required`; a single scenario given a case => `case-not-allowed`; an undeclared case => `unknown-case`. These are **call** errors (usage), presented separately from "the file has a problem" issues.
3. At runtime it is **re-verified** (`verifyCatalogSnapshot(entry, identity)`): the sha256
   of the actual bytes must equal the digest recorded in the index; the reference derived from the document `meta` must equal the reference promised by **that row's own case**; `sourceKind` must be `catalog`.
4. Any mismatch => exit-2 `preflight-refused`, zero launches, zero reports.

**The index is only a discovery device, not the content source of truth**: the file changed
but the index was not rebuilt => the run fails closed, instead of using an old index to simulate new bytes. The index is built by `buildCatalogIndex` from the real bytes (a duplicate effective reference is a promotion conflict, not "first come first served").

Generating and verifying are both repository commands; their forms and exit codes are in §12.4 and §12.5:

```bash
npm run catalog:index   # write scenarios/catalog/catalog.index.json
npm run catalog:check   # verify the committed index still describes these bytes
```

## 11. ReportV2: identity, layout and sanitizeV2

New runs **only** write **ReportV2** (`src/report/v2/*`): since the hard cutover of `pi-workflow-simulator#68`, `.ts`/`.js`/`.mjs` inputs always exit 2 with `scenario.unsupported-format`, and there is no run path that would write ReportV1. Old ReportV1 is only a **historical evidence format**, cleaned independently by `scripts/legacy/sanitize-report-v1.mjs`; the two `reportSchemaVersion` values differ, and either validator refuses the other version.

### The identity five-tuple

`scenario = {path, contractVersion: 2, sha256, sourceKind, reference}`:

- `path` is the realpath; `sha256` is the **content identity** (the content sha is the revision; there is no self-reported revision field);
- `sourceKind` is derived from the realpath (draft / catalog) and cannot be self-reported by the document;
- `reference` can only be derived from the validated `meta`.

`report.scenario` and `preflight.scenario` must be **deep-equal as the same object** (`src/report/v2/validate.ts`); at build time the document `meta`, the realpath profile, the preflight target and the layout are also cross-checked in five segments (`checkIdentity` in `src/report/v2/build.ts`), and any mismatch is an exit-4 `report-failed`.

### Artifact layout

```text
.pi/artifacts/runs/<sourceKind>/<scenario-ref-slug>/<scenarioSha256>/<targetSha256>/<run-id>/
```

Each of the five segments prevents one kind of version mixing: a draft and a curated scenario with the same bytes do not share a directory; the same name in different families do not share a directory; changing the bytes changes the directory; changing the target changes the branch; two concurrent runs each get their own run-id. The layout is assembled in one place, `reportLayoutV2`, and the read-back after writing **re-derives the layout from the written report's own identity** and requires equality.

The read-back checks only the in-memory identity against the written report and **does not re-read the scenario file**: changing the disk after the run cannot retroactively invalidate the evidence of the run that already happened.

### sanitizeV2

"pi-workflow-simulator sanitize" dispatches on the report's own `reportSchemaVersion`:

- a V1 report -> the original marker-style export (`[removed: ...]`), bytes unchanged;
- a V2 report -> `sanitizeV2`: **delete** rather than mark (`src/report/v2/sanitize.ts`). Deletes `scenario.path`, `target.path`, `preflight.cwd`, `preflight.agents[].path`, the whole `artifacts` block and `calls[].params.task`; keeps `contractVersion/sourceKind/reference/sha256`, `target.sha256`, the predicate registry digest, the verdict and the expectation.
- The copy has no `reportSchemaVersion`, so `validateReportV2` refuses it; the removal list and the document are reconciled in both directions (`validateSanitizedReportV2`), and the copy may not retain any local absolute path.
- Irreversible: not even the filename is kept (V1's `local-path-basename` marker kept the basename); the only back-reference is the one-way sha256 digest of the original report.

## 12. Author guide: draft -> curated -> published

This section states only the steps **this repository can run right now**, and every one has a counterpart in code. Terms are in [CONTEXT.md](../CONTEXT.md); the lifecycle decision is `pi-workflow-simulator#40`, and families and cases are in `#43`.

### 12.1 Where drafts are written and how

| Fact | Evidence |
| --- | --- |
| Draft path `scenarios/drafts/<incident>/<session>/<name>.scenario.json`; all three segments must be kebab-case | `resolveDraftLocation` / `classifyDraftSegment` in `src/drafts/layout.ts` |
| Before overwriting, the old bytes are archived as `revisions/<name>.<oldSha>.scenario.json`; the archive uses `open wx` and never overwrites | `writeDraftScenario` in `src/drafts/write.ts` |
| The new current is first written to a staging file in the same directory, then atomically replaced by `rename` | `stagingPathFor` (`src/drafts/layout.ts`) |
| Writing the same bytes is a no-op (`mode: "unchanged"`) and creates no empty revision | `DraftWriteMode` (`src/drafts/types.ts`) |
| Only `.scenario.json` is accepted; symlinks, `..`, out-of-range segments and non-regular files are named refusals | the ten codes in `DRAFT_REFUSAL_CODES` (`src/drafts/types.ts`) |
| The writer **does not judge whether the document is valid**: it owns bytes and directories only; validity is `validate`'s job | file header of `src/drafts/index.ts` |
| The content sha is the revision number; there is no self-reported revision field | identity #42 §1; `sha256OfBytes` (`src/drafts/digest.ts`) |
| The read side can read the current or a named revision | `readDraftScenario` / `readDraftRevision` (`src/drafts/read.ts`) |

### 12.2 Drafts and the catalog share a Schema but are **not** the same profile

The profile is derived from the realpath and cannot be self-reported by the document (`deriveScenarioProfile` in `src/scenario/json/profile.ts`):

| Directory | sourceKind | Schema | Extra requirements |
| --- | --- | --- | --- |
| `scenarios/drafts/` | `draft` | `schemas/v2/scenario.draft.schema.json` | no source/teeth/reviewRef requirement |
| `scenarios/catalog/` | `catalog` | `schemas/v2/scenario.catalog.schema.json` | must carry `meta.source`, `teeth` and `reviewRef` |

So "it passes `validate` in the draft directory and fails once moved into the catalog directory" is **expected**: it says the curation requirements are not complete yet. `validate` and `run` use the same profile (`validateScenario` in `src/cli/validate.ts`); there is no second set that is "lenient on the author side, strict on the run side".

### 12.3 Curating: move the bytes into the catalog, then rebuild the index

```bash
cp scenarios/drafts/<incident>/<session>/<name>.scenario.json \
   scenarios/catalog/<family>/<name>.scenario.json
npm run catalog:index        # rebuild the index from the real bytes
npm run catalog:check        # confirm with the same validation that the index still describes these bytes
```

- The index is built by `buildCatalogIndex`, rendered by `renderCatalogIndex` and written atomically by `writeCatalogIndex` with staging+rename (`src/catalog/{build,write}.ts`); a **refused build writes nothing**, so a bad document cannot swap a good index for an empty one.
- One `.pack.json` has one row per carrier case, and multiple rows share the same `path` and `sha256` (contract #43 §2).
- The index registers only documents under `scenarios/catalog` (`catalogDocuments`, `src/catalog/documents.ts`).

### 12.4 The index's named failures, and one counter-proof

`npm run catalog:check` reads the committed index, validates the document shape with the same parser the runtime uses (`parseCatalogIndex`), then recomputes the identity of each row with A3's compiler and hands it to `verifyCatalogSnapshot`:

| Case | code | Criterion |
| --- | --- | --- |
| The same effective reference, or the same `path`+`case`, appears twice | `duplicate-selector` | `src/catalog/document.ts` |
| The path is not a package-internal catalog relative path (absolute, backslash, `..`, empty segment, outside `scenarios/catalog/`) | `invalid-path` | same + the second lexical guard in `resolveEntryPath` |
| The reference derived from the document `meta` differs from the one the row promises | `invalid-value` | `verifyCatalogSnapshot` (`src/catalog/verify.ts`) |
| The sha256 of the actual bytes recorded in the row differs from the index | `invalid-value` (the message gives both digests) | same |
| The catalog has a document but the index has no row for it | `missing-required` | `verifyCatalogIndex` (`src/catalog/integrity.ts`) |
| An index row points at a nonexistent file | `unreadable-source` | same |

**Counter-proof: changing a draft's bytes needs no index rebuild.** The index domain is
`scenarios/catalog`, and drafts are outside it; `test/catalog/catalog-integrity.test.ts` changes the draft bytes directly and then asserts that the index bytes **did not change**, that `verifyCatalogIndex` still passes, and that the draft pipeline (`compileScenarioCase`) reads the `sha256` of the new bytes. The same change made in the catalog directory necessarily fails closed - both halves together are "the index indexes curated assets only".

### 12.5 Exit codes of the two commands

| Command | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `npm run catalog:index` | written (stdout gives the path and row count) | build refused: stderr prints `- <code> <pointer>: <message>` per line | usage error (subcommand/arguments) |
| `npm run catalog:check` | the index matches the bytes | same as above | same as above |

Both commands accept `--root <package-root>` to verify **another package root** (for example a promotion worktree):

```bash
npm run catalog:check -- --root /abs/promotion-worktree
```

The command implementation is in `src/catalog/command.ts`: `runCatalogIndexCommand` returns only `{exitCode, stdout, stderr}` (a testable pure value), and `catalogIndexScript` prints and sets `process.exitCode`. The package root defaults to the caller's package root and
**does not** spread from here into `run`/`validate`: the simulation entry still accepts only
`--cwd` or the scenario's `context.cwd`.

### 12.6 What enters the release package

| Direction | Content |
| --- | --- |
| In the package | `dist/`, `schemas/v2/`, `scenarios/catalog/`, `README.md`, `CHANGELOG.md`, `LICENSE`, plus `package.json` and `bin/` that npm always carries |
| Not in the package | `scenarios/drafts/`, `scenarios/candidates/`, `artifacts/`, `scratch/`, `test/`, `src/`, `scripts/`, the old TS incident scenarios (`scenarios/r*/**.ts`), and everything under `docs/` (including this page) |

The single source of truth for the release list is `files` in `package.json`; `test/extension/package-entry.test.ts` pins that list item by item, and `test/catalog/release-assets.test.ts` measures it with two real `npm pack --dry-run --json` runs. Change one and you must change the other - which is also why this page, although it does not enter the package, is still the author's first entry point.

The basis is `files` in `package.json`; the measurement is two real `npm pack --dry-run --json` runs: the real tree (both directions in `test/catalog/release-assets.test.ts`) and a staged package built from **the same manifest** (proving that `scenarios/catalog` ships once it has content). `test/extension/pack-manifest.test.ts` has another independent assertion of the same fact.

**Repository tree.** In one paragraph: `src/cli/` holds the thin `run`/`validate`/`sanitize` adapters over one pipeline; `src/extension/` exposes the `simulate_workflow` and `validate_workflow_scenario` Codemode tools; `src/scenario/` does the byte snapshot, strict validation, predicate compilation and the runner, with JSON v2 loading under two validation profiles (`src/scenario/json/`), a versioned pure-predicate registry (`src/predicates/`) and case selection plus compilation (`src/scenario/compile/`); `src/catalog/` resolves `catalogId` and builds/verifies `catalog.index.json`; `src/drafts/` is the author-side draft writer (atomic replace, content-sha revisions, closed refusal vocabulary); `src/report/` builds, lays out and sanitizes ReportV2 (`src/report/v2/`); `src/kernel/` holds the Fake Launch injection and the event trace; `src/preflight/` checks scenario, target and digest; `scripts/` holds the gate helpers (`scripts/legacy/` is repository-only); `scenarios/` is exactly `catalog/`, `drafts/` and `candidates/` (the e2e fixture tree lives in `test/scenarios/`); `test/` holds the node:test suites, one directory per area; `docs/` holds usage, decisions, vendor provenance and the evidence archive. `src/vendor/pi-subagents/**` is the byte-identical vendored kernel measured by `test/vendor/vendor-provenance.test.ts`; see [docs/vendor-manifest.md](vendor-manifest.md). A non-JSON input is the exit-2 refusal `scenario.unsupported-format`, and old ReportV1 evidence is exported by the frozen, unpackaged `scripts/legacy/sanitize-report-v1.mjs`.

## 13. R9-R13 carriers (pi-workflow-simulator#67)

The 27 authored `.ts` files of R9-R13 (the C0 frozen commit `13229c7` plus R10's shared definitions) have been migrated into **12 carriers / 25 cases**, all under two new families. The family criterion is contract #43 §3: a family describes only the failure mechanism, a carrier describes only the logical target carrier, and only the same family+carrier+targetSha with identical args is the same pack.

| Family | Carrier | Cases | Target script (package-root relative) | Mechanism |
| --- | --- | --- | --- | --- |
| `round-loop-gating` | `loop` (pack) | 13 | `scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js` | Bounded round loops read a machine-readable declaration block (fenced block / YAML frontmatter / `STATE=` line) |
| `round-loop-gating` | `loop-resume-rounds` | 1 | same | Resume: the verdict is handed over by **file path**, and the report path is derived in one place |
| `governed-lane-barrier` | `governed-lane` (pack) | 2 | `scenarios/catalog/governed-lane-barrier/targets/governed-lane.js` | Lane serial hard barrier + bounded repair rounds |
| `governed-lane-barrier` | `clean-pass-r1` / `worker-fails-barrier` | 1 / 1 | same | A repair-round runTag rename still dispatches twice; under throw modelling the barrier does not fail |
| `governed-lane-barrier` | `clean-pass-2` / `clean-pass` / `bounded-rounds-r3` | 1 / 1 / 1 | same | Dispatch shape: ticket number / own cwd / own gate / host-named command |
| `governed-lane-barrier` | `clean-pass-3` / `hardening-r1` / `resume-guard-r2` / `worker-fails-barrier-2` | 1 / 1 / 1 / 1 | same | Same as above, plus dispatch without `model`; repair items go into the task brief one by one |

Running any one (verdict meaning as in §4, artifact is ReportV2):

```bash
pi-workflow-simulator run --catalog-id round-loop-gating/loop--stall --cwd /abs/project
pi-workflow-simulator run --catalog-id governed-lane-barrier/resume-guard-r2 --cwd /abs/project
```

Four machine-checkable facts (all measured by `test/scenario/r9-r13-pack*.ts`, not declared by this page):

1. **Assertion census in both directions**: every case's JSON check names equal the TS check
   names or `<ts>/<aspect>`; one fewer is a dropped assertion, one more is an invented
   assertion. The directory reconciliation counts the two shared `definition.ts` modules
   too: 27 files, no more and no fewer.
2. **Four-axis differential**: each of the 25 legs is run twice (TS module vs JSON case),
   comparing `execution.outcome`, the launch trace (`key@occurrence` + each launch's
   params), `verdict`, and the failed set (both sides explicitly assert it is empty).
3. **teeth**: every case has at least one control pointing at a published mutation witness
   under `witnesses/`, with a receipt under `teeth/`; on regeneration it must still be
   `VIOLATION` with the failed set exactly equal to the declared set, and the witness bytes
   unchanged before and after the run.
4. **provenance**: one `provenance/<carrier>.json` per carrier,
   `authoring.sha256 == target.sha256` (R9-R13 has no re-anchor, consistent with the graded
   preservation rule for R14/R15), with `recordedBy`/`evidence`/decision tickets
   machine-readable.

**Historical boundary**: the TS modules under `scenarios/r9/`, `scenarios/r10-aether536/`
... `scenarios/r13-aether553/` are **historical evidence** - the differential reads them and provenance cites them, but production does not treat a TS scenario as an entry point. The retirement of the ESM loading mechanism itself belongs to the hard-cutover ticket (`pi-workflow-simulator#36`, closed by C5), not to this migration.
