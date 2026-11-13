# config/export-surface — the review ledger

This directory is the **review fact source** for the export-surface guard
(`scripts/check-export-surface.mjs`, ADR #89 sections 2-5). The raw knip JSON is generated
evidence; the files here are what a reviewer signed.

| File | Holds |
| --- | --- |
| `manifest.json` | schema version, exact knip version, census/profile/command fingerprints, the declared shard list, and the signed actionable population |
| `public-contract.json` | audited exports on the real publish chain (`package.json#exports`), with the evidence that publishes each one |
| `exceptions.json` | audited exceptions for things the static census cannot see (dynamic entries, fixtures, special compatibility), each with executable runtime evidence |
| `baseline/*.jsonl` | actionable debt only: one structured finding per line, shrink-only |
| `reanchors.jsonl` | explicit one-to-one moves of a frozen identity |
| `census-change/**` | reviewed census re-freezes: the summary record plus the raw knip reports it is signed against |

## Canonical build state (`manifest.censusBuild`, #100)

knip maps a `package.json` publish target (`./dist/index.js`) back to its authored module only
when the compiled file exists — its own debug log prints `Source mapping dist/index.js →
src/index.ts` only then. At one commit this repository therefore measured `default=57` with
`dist/` present and `default=75` without it, which is not reproducible in the sense of ADR #89
section 5.

The ledger now declares **how the measurement tree is prepared**, and `check:exports` runs
that preparation before either profile is measured:

```json
"censusBuild": {
  "mode": "clean-build",
  "command": ["npm", "run", "build"],
  "outputDir": "dist",
  "requiredOutputs": ["dist/index.js", "dist/contracts/index.js"],
  "reason": "why this preparation exists"
}
```

Rules:

- the contract is part of `commandFingerprint` (mode/argv/outputDir/requiredOutputs), so
  editing it is `CENSUS_INPUT_CHANGED` instead of a silent re-classification;
- `mode: "clean-build"` is **proven, not declared**: the guard plants a probe file inside
  `outputDir` and requires the command to remove it. A command that reuses a stale build keeps
  the probe and is refused;
- every `requiredOutputs` entry must exist and be non-empty afterwards;
- a missing contract, a failed build or an unproven clean build is
  `CENSUS_BUILD_STATE_UNAVAILABLE` and `diff.status = "skipped"`: no population (neither 57
  nor 75) is classified, and the census is not even run;
- a replay (`--replay`) records `build.status = "replayed"` — it measures captured knip output,
  so the tree's build state cannot leak into it.

## Exception contract (`exceptions.json`)

Every entry needs `identity`, `owner`, `reason`, `evidence`, `reviewTrigger`, `profiles`
and `runtimeProbe`. Missing runtime evidence is `REGISTRY_EXCEPTION_INCOMPLETE`; it is never
silently whitelisted.

`runtimeProbe` is structured, and a shell string is refused by shape:

- `argv` — `string[]`, a program and its arguments. `argv[0]` must be `node`; the guard runs it
  with `shell: false`, so a quoting/globbing string cannot be interpreted.
- `expectExit` — the exit status the probe must produce. A probe that ran but failed proves
  nothing about the runtime path, so the mismatch is `EXCEPTION_PROBE_FAILED`.
- `timeout` — a bounded budget in milliseconds (1..600000). A hanging probe fails the gate; it
  never blocks CI.
- `consumers` — stable consumer identifiers, grammar `package.json#scripts.<name>`.
  Duplicates and any other grammar are `REGISTRY_SCHEMA_INVALID`.

The probe must be **read-only**. It exists to prove that the runtime path an exception claims
is real, not to mutate the tree being audited; a probe that writes would make the guard's own
measurement untrustworthy. The catalog exceptions run the real node entry with the `verify`
subcommand, which only reads and cross-checks.

`check:exports` executes every probe on every run (identical argv is executed once per run),
records the real exit status/signal/output tail in the machine report under `probes`, and fails
with the stable code:

- `EXCEPTION_PROBE_FAILED` — could not start, timed out, or exited with something other than
  `expectExit`;
- `STALE_EXCEPTION_CONSUMER` — the registered consumer set is not exactly the set the tree has.

## Consumer derivation

The real set is measured, not trusted:

1. every `package.json` script is scanned for the string dynamic import the census cannot see
   (`await import('./m.ts'); m.symbol(...)`);
2. the imported module is followed through its re-export list (`export { x } from`,
   `export * from`) down to the module that declares the symbol, because knip reports the
   barrel edge and the declaration edge as two identities;
3. an exception's consumers are the scripts whose chain contains the exception's module.

The comparison is bidirectional and exact: a registered consumer the tree no longer reaches
(`missing`) and a consumer the tree reaches that is not registered (`extra`) both fail. That is
what makes "delete just one of two equivalent consumers" fail by name.

Boundary: only `package.json` scripts are recognised. A consumer reached from another file
(a standalone `.mjs`, a CI config) cannot be registered, because no consumer identifier outside
`package.json#scripts.*` can be verified — the grammar is closed on purpose rather than
accepting an unverifiable claim. Widening it (for example a declared script path plus a parser)
is a separate mechanism change, tracked with the S5 backlog below.

## Production cascade (manifest.productionCascade, #101)

The class exists for one measured fact: an export declared in a module the production graph
reaches, whose *only* consumers are modules the same production profile reports as **unused
files**. #95 left exactly two of them actionable (`src/predicates/digest.ts#sha256Hex`,
`src/scenario/compile/build.ts#buildScenarioPack`); their consumers are `src/dedupe/**` and
`src/lifecycle/**`, which are not addressable through `package.json#exports`,
`pi.extensions`, `bin` or a script, so #100 refused to manufacture entry roots for them.
Rooting the two barrels was measured (#95 S4f): actionable 2 -> 19, because an entry's own
unused surface becomes findings, and none of the 19 can reach zero without an exception.
Global `includeEntryExports=false` was measured too: it hides 21 contract + 2 exception
identities and *still* leaves two actionable.

So the class is **derived, frozen and not legal**:

- **derived**: `scripts/export-surface/consumers-graph.mjs` walks the shipped tree (`src/`,
  the `tsconfig.build.json` rootDir) every run and computes the consumer set; `src/` is the
  only tree whose imports count, because a test reference is precisely what the production
  profile exists to ignore;
- **verified**: every consumer must be reported as an unused file by the production profile.
  A shipped consumer is `PRODUCTION_CASCADE_CONSUMER_SHIPPED`, an empty consumer set is
  `PRODUCTION_CASCADE_UNCONSUMED` (the negative control: an export nobody consumes can never
  be parked here), a changed set is `PRODUCTION_CASCADE_CONSUMER_MISMATCH`, and a record whose
  finding disappeared is `PRODUCTION_CASCADE_STALE`;
- **frozen**: the identity list is reviewed, one exact `kind:module#symbol` at a time, with a
  single `owner`/`reason`/`reviewTrigger` block. An identity that satisfies the derivation but
  is not enrolled fails as `PRODUCTION_CASCADE_EXPANSION`, so the class cannot grow by adding
  a dead export next to a dead consumer;
- **not legal**: the count ships as `summary.cascade` and is excluded from both `legal` and
  `actionable`, so "actionable = 0" is never a relabelling and the legal population
  (21 contract + 2 exceptions + 55 vendor parity = 78) does not inflate.

Leaving the class is a normal reduction: make a consumer production-reachable (it then has a
shipped consumer, so the record is refused and must be deleted) or delete the export. Both are
visible as ledger changes in the same commit, exactly like a baseline removal.

## Declared gaps (not silent)

- **Legal categories are not profile-checked.** `public-contract` and `vendor-parity` findings
  are legal by publication-chain / parity evidence, so `diff.mjs` does not run the
  `profilesBeyond` check on them. Enforcing it would require a `profiles` field on every
  `public-contract.json` entry and a re-signed ledger, which is S5 work. The gap is declared in
  every machine report as `policies.legalProfileCheck` (`enforced: false`, `deferredTo: "S5"`).
- **Consumer grammar is limited to `package.json#scripts.*`** (see the boundary above); S5.
- **Per-consumer invalidation was the #95 N6 hole**: the ledger guard reduced two script
  consumers of one export to an identity set. The production guard now owns the consumer-level
  comparison; the ledger guard's identity-level claim is unchanged and no longer the only proof.
