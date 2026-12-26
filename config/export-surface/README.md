# config/export-surface — the review ledger

This directory is the **review fact source** for the export-surface guard
(`scripts/check-export-surface.mjs`, ADR #89 sections 2-5). The raw knip JSON is generated
evidence; the files here are what a reviewer signed. The long-term rationale, the nine
rulings behind this contract and the upgrade procedure are
[ADR-002](../../docs/decisions/ADR-002-export-surface-governance.md); this page documents
what the directory *is* and how to read a refusal.

| File | Holds |
| --- | --- |
| `manifest.json` | schema version, exact knip version, census/profile/command fingerprints, the declared shard list, and the signed actionable population |
| `public-contract.json` | audited exports on the real publish chain (`package.json#exports`), with the evidence that publishes each one |
| `exceptions.json` | audited exceptions for things the static census cannot see (dynamic entries, fixtures, special compatibility), each with executable runtime evidence |
| `baseline/*.jsonl` | actionable debt only: one structured finding per line, shrink-only |
| `reanchors.jsonl` | explicit one-to-one moves of a frozen identity |
| `census-change/**` | reviewed census re-freezes: the summary record plus the raw knip reports it is signed against |

## Running it, and reading the report

```bash
npm run check:exports    # also reached through check:deep -> gate -> CI
npm run check:exports -- --baseline-ref <40-hex-commit>   # pin the ratchet's upper bound
npm run check:exports -- --replay <dir>                  # measure captured default/production JSON
```

Exit codes are the contract: **0** clean, **1** at least one diagnostic, **2** usage error.
The machine report goes to `.pi/artifacts/runs/export-surface/report.json` (gitignored) and keeps
**every** finding and every diagnostic — grouped by code, with the derived census
populations, the build receipt, the executed probes, the derived cascade consumer sets and the
declared policies. The console prints a summary by code plus that path; it never prints a
"first N" slice.

`--root`, `--registry` and `--report` relocate the measured tree, this ledger and the report
(that is how the guard is exercised against a copy without moving the reviewed bytes).

## Baseline, anchor and reanchor

`manifest.baselinePopulation` is a count **and** a digest over the canonical lines
`identity|classification|profiles|owner` (sorted); reason text is outside it. Add, remove,
relabel or re-profile a line and the run is `BASELINE_MUTATED` until the manifest is re-signed
in the same change. The working ledger is also compared with its own copy at a commit that
predates the change (`--baseline-ref`, else `PWS_EXPORT_BASELINE_REF`, else
`git merge-base HEAD origin/main`): an identity that exists now but not at the anchor is
growth even after a re-sign, an identity that disappeared is the cleanup, and an anchor that
cannot be resolved is `BASELINE_ANCHOR_UNAVAILABLE` rather than a self-comparison against
`HEAD`.

`reanchors.jsonl` is the only way a rename or a move keeps its history: one-to-one, source in
the baseline, old absent, new present, same issue kind, no profile widening, and net-neutral.
The current baseline is **empty**, so a new actionable identity has nowhere to hide.

## Drift codes

Every code is an error; there are no warnings. The code names the mechanism, the diagnostic
names the identity and profile, and the hint names the edit.

| Code | Meaning | What clears it |
| --- | --- | --- |
| `CENSUS_TOOL_FAILURE` | knip could not run, or its output could not be trusted | fix the toolchain (`npm ci`), never the ledger |
| `CENSUS_SCHEMA_INVALID` | knip output parsed but does not match the report schema | a reviewed re-freeze (`manifest.censusChange`) |
| `CENSUS_INPUT_CHANGED` | version/config/argv/build fingerprint no longer matches the manifest | revert the input, or re-freeze under review |
| `CENSUS_BUILD_STATE_UNAVAILABLE` | the measurement tree was not prepared as `manifest.censusBuild` declares | run the declared build; a stale/absent/reused build is refused |
| `CENSUS_DUPLICATE_IDENTITY` | one profile reported the same logical identity twice | fix the normaliser or the tool output |
| `REGISTRY_MISSING` | this directory, its manifest or a declared file is absent | restore the file |
| `REGISTRY_SCHEMA_INVALID` | malformed JSON, wrong type or unknown key | fix the record to the schema |
| `REGISTRY_SHARD_MISSING` / `_EXTRA` / `_DUPLICATE` / `_UNREAD` | the declared shard set and the disk (or the visited set) disagree | make `manifest.baselineShards` equal the directory, one entry each |
| `REGISTRY_BROAD_GLOB` | a glob or prefix stands in for one exact identity | name the identity |
| `REGISTRY_DUPLICATE_CLASSIFICATION` | one identity is classified twice | keep one home |
| `REGISTRY_EXCEPTION_INCOMPLETE` | an exception lacks owner, reason, evidence, review trigger, profiles, probe or consumers | complete it — an incomplete exception is a whitelist |
| `CONTRACT_SURFACE_UNRESOLVED` | `package.json#exports` does not map to authored modules | fix the publish chain |
| `CONTRACT_SURFACE_EXPANSION` | an export on the published surface is not audited | add its publish-chain evidence to `public-contract.json` |
| `NEW_FINDING` | an identity the ledger declares nowhere | delete the export, or classify it |
| `NEW_PROFILE` | a declared identity gained a scan profile — actionable **or** legal (`public-contract` / `vendor-parity`, since #102) | review it, then extend that record's `profiles` (or the vendor rule's) |
| `UNCLASSIFIED_FINDING` | a record with no legal category | classify it |
| `STALE_BASELINE` | an actionable line whose finding disappeared | delete the line in the same change |
| `STALE_EXCEPTION` | an exception whose finding disappeared | re-review or delete it |
| `STALE_EXCEPTION_CONSUMER` | the registered consumer set is not the set the tree reaches (both `missing` and `extra` are named) | fix the consumer list, or restore the consumer |
| `EXCEPTION_PROBE_FAILED` | the read-only probe could not start, timed out or exited differently | fix the runtime path or the declared `expectExit` |
| `BASELINE_MUTATED` | the population changed without a re-sign, or grew against the anchor | re-sign in the same change, or drop the growth |
| `BASELINE_ANCHOR_UNAVAILABLE` | the base commit cannot be resolved or read | provide a usable `--baseline-ref` |
| `CENSUS_CHANGE_EVIDENCE_CHANGED` | a signed re-freeze's evidence bytes moved | restore the evidence, or re-sign |
| `CENSUS_CHANGE_INCONSISTENT` | the re-freeze contradicts its own evidence or the real growth since its base | fix the signature; it is a review record, not a whitelist |
| `REANCHOR_INVALID` | a chain that is not one-to-one and normalised | state one source and one target |
| `REANCHOR_UNKNOWN_SOURCE` | the move's source is not in the actionable baseline | reanchor actionable debt only |
| `REANCHOR_OLD_PRESENT` | the old identity is still reported | finish the move |
| `REANCHOR_NEW_ABSENT` | the new identity is not reported | point at the identity that exists |
| `REANCHOR_PROFILE_EXPANSION` | the move would widen the reviewed profile set | keep the narrower set or review it |
| `REANCHOR_NET_INCREASE` / `_NET_DECREASE` | the ledger size changed through a reanchor | a move is quantity-neutral; a shrink is a cleanup |
| `PRODUCTION_CASCADE_EXPANSION` | an export satisfies the cascade derivation but is not enrolled | delete the export, or audit it into `manifest.productionCascade` |
| `PRODUCTION_CASCADE_UNCONSUMED` | an enrolled identity has no shipped consumer | retire the record |
| `PRODUCTION_CASCADE_CONSUMER_MISMATCH` | the derived consumer set differs from the ledger | update the record (or restore the consumer) |
| `PRODUCTION_CASCADE_CONSUMER_SHIPPED` | a consumer is inside the production graph | the export is shipped code: leave the class |
| `PRODUCTION_CASCADE_STALE` | the census stopped reporting the identity | delete the record |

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

## Contract entries (`public-contract.json`)

Every entry needs `identity`, `evidence`, `reviewTrigger` **and** `profiles` — the scan
profile(s) the contract review actually covered. A missing `profiles` field is
`REGISTRY_SCHEMA_INVALID` naming the field, and a finding reported in a profile the entry
does not declare is `NEW_PROFILE`. Vendor parity follows the same rule with one declaration
per `modulePrefix` in `manifest.vendorParity[].profiles`, because parity is derived by prefix
rather than hand-listed per identity. The policy ships in every report as
`policies.legalProfileCheck`.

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
- `consumers` — stable consumer identifiers. Three derivable forms, and nothing else:
  `package.json#scripts.<name>`, `package.json#pi.extensions.<index>` and
  `file#<bin|tools|scripts>/<path>`. Duplicates, an unregistered root (`src/`, `test/`,
  `dist/`) or any other grammar is `REGISTRY_SCHEMA_INVALID`, and the refusal echoes the
  legal grammar.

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

The real set is measured, not trusted. Three forms are derived, and each one ends in the same
chain walk (`export { x } from`, `export * from`) to the module that declares the symbol,
because knip reports the barrel edge and the declaration edge as two identities:

1. **scripts** — every `package.json` script is scanned for the string dynamic import the
   census cannot see (`await import('./m.ts'); m.symbol(...)`);
2. **extension routes** — every `package.json#pi.extensions.<index>` entry is mapped back to
   its authored module through `tsconfig.build.json` (`outDir` → `rootDir`, so `./dist` →
   `dist/index.js` → `src/index.ts`). This is the only legal way to name a `dist` consumer:
   `file#dist/…` is refused, because `dist` is a build mirror and the authored file is the
   fact;
3. **runtime files** — a `bin/`, `tools/` or `scripts/` file counts when one of the modules it
   imports or re-exports reaches the symbol through the exception's module. Files outside
   those roots cannot be named (`src/` is the census body, `test/` is not shipment evidence).

The comparison is bidirectional and exact: a registered consumer the tree no longer reaches
(`missing`) and a consumer the tree reaches that is not registered (`extra`) both fail. That is
what makes "delete just one of two equivalent consumers" fail by name.

Derivation is fail-closed: an unparseable `package.json`, an extension route that maps to no
authored module, or an unreadable runtime root contributes an empty derived set **and a reason**,
so an exception whose consumers cannot be proven shows up as `STALE_EXCEPTION_CONSUMER` with its
reasons attached instead of passing quietly.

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

Both policies that `#96` declared here are **executed** since `#102`; this section now records
only the reading of them, not an open gap:

- **Legal categories are profile-checked.** `diff.mjs` runs `profilesBeyond` on
  `public-contract` and `vendor-parity` too. The declared side is
  `public-contract.json#entries[].profiles` (one reviewed set per identity) and
  `manifest.vendorParity[].profiles` (one reviewed set per derived `modulePrefix`). An
  out-of-ledger profile is `NEW_PROFILE` naming identity / beyond / declared / classification
  and is not counted as legal; a record with no `profiles` is `REGISTRY_SCHEMA_INVALID`.
  The machine report states it as `policies.legalProfileCheck { enforced: true, code,
  checkedCategories, derivation }`.
- **The consumer grammar is the three derivable forms above**, not just
  `package.json#scripts.*`; the `src`/`test`/`dist` roots are refused by name with the grammar
  echoed.
- **Per-consumer invalidation was the #95 N6 hole**: the ledger guard reduced two script
  consumers of one export to an identity set. The production guard now owns the consumer-level
  comparison; the ledger guard's identity-level claim is unchanged and no longer the only proof.
