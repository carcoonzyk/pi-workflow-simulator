# ADR-002: Govern the export surface with a reviewed ledger, not a number

- Status: Accepted
- Date: 2026-11-13
- Issues: planning map `pi-workflow-simulator#85` (closed); decisions `#86`-`#90`;
  construction `#91`-`#95`; final acceptance `#96`; mechanism corrections `#97`-`#101`;
  mechanism closure `#102` (legal-profile enforcement and the consumer grammar)
- Deciders: HITL rulings recorded in `#87` (comment 9877), `#88` (9873), `#89` (9884),
  `#90` (9890); corrections measured in `#92`-`#101`
- Complements [ADR-001](ADR-001-vendoring.md) (vendored bytes are the audit property)

## Context

knip reports unused `exports`/`types`; it does not know which of them are *allowed* to
exist. Measured on this repository (`#86` at `5590852`, local knip 6.44.2):

- the naked gate (`knip` with `knip.json`'s `include`) covered **none** of them: 0 issues,
  exit 0, while `--include exports,types` reported **443 findings over 92 files**;
- only **70** of those were genuinely dead declarations; the rest were the published
  contract, vendored parity, entry-module surface and scaffolding;
- the tool that finds them has **no baseline and no ratchet**, and no per-symbol
  configuration whitelist — its only tolerance knob is a global issue count.

So "delete 443 things" is not a goal, and "make knip exit 0" is not a gate: a raw count
cannot distinguish a new unused export from a renamed module, from a tool upgrade, from a
finding the ledger already reviewed. The decision is therefore to measure, classify and
ratchet — and to keep the number that *can* go to zero (`actionable`) separate from the
numbers that legitimately cannot (`legal`, `cascade`).

## Decision

### 1. Mechanism boundary: a thin in-repo guard around the local knip reporter

`scripts/check-export-surface.mjs` is the only public entry. It parses arguments,
orchestrates and owns the exit status (0 clean, 1 at least one diagnostic, 2 usage); every
decision lives in a sibling module under `scripts/export-surface/` so it is testable
without a subprocess. knip *discovers*; the guard *decides*: normalisation, dual-profile
aggregation, legal classification, the actionable baseline, diff/ratchet/reanchor and
diagnostics.

Fixed constraints:

- the **local** binary (`node_modules/.bin/knip`, never `npx`) with the JSON reporter;
- the explicit issue set `exports,types,nsExports,nsTypes` — the local `--exports`
  shortcut is not equivalent (it reproducibly drops the 3 `nsExports` findings);
- **both profiles always run** (`default`, `production`); the census loop never breaks,
  never returns early and never consults the other profile's result, because the two are
  not in a subset relation and one cannot stand in for the other;
- no knip preprocessor (the governance semantics would hide inside a tool extension
  point), no `--max-issues` (a global count is not a ratchet), no `--no-exit-code`
  (that swallows the difference between "findings" and "could not run"), no `--fix`
  (source changes are reviewed edits, never a gate side effect), and no enabling
  `exports,types` in `knip.json` (that would let the naked gate bypass the classifier);
- `check:exports` is called by `check:deep`, which is part of `gate` and CI, so there is
  one gate and no optional weekly variant;
- a measurement the guard cannot trust (missing binary, unparseable output, schema drift,
  duplicate identity, unreadable input) is a `CENSUS_*` **error**; it is never "zero
  findings".

### 2. The registry is the single review fact source

`config/export-surface/` is versioned, reviewable and sharded; the raw knip JSON is
generated evidence and may not be hand-edited.

| File | Holds |
| --- | --- |
| `manifest.json` | schema version, exact knip version, governed kinds, profiles, input digests, profile/argv/command fingerprint, the complete shard list, the signed baseline population, vendor parity, the production cascade, the reviewed census change and the canonical build contract |
| `public-contract.json` | audited published exports, each with the publish-chain evidence that publishes it and the scan profile(s) the review covered |
| `exceptions.json` | dynamic entry / fixture / compatibility exceptions, each with executable runtime evidence |
| `baseline/*.jsonl` | actionable debt only, one structured finding per line, split by semantic domain |
| `reanchors.jsonl` | explicit one-to-one identity moves |
| `census-change/**` | reviewed re-freezes: the signed summary plus the raw reports it was signed against |

Completeness is enforced, not assumed: every declared shard must be read and every shard
on disk must be declared (`REGISTRY_SHARD_MISSING` / `_EXTRA` / `_DUPLICATE`, and
`_UNREAD` for a first-N read); one identity may be classified once
(`REGISTRY_DUPLICATE_CLASSIFICATION`); a glob or prefix instead of one exact identity is
`REGISTRY_BROAD_GLOB`; an incomplete exception is `REGISTRY_EXCEPTION_INCOMPLETE`; a
malformed or unknown-key file is `REGISTRY_SCHEMA_INVALID`; a missing directory or
manifest is `REGISTRY_MISSING` — never a clean pass.

### 3. Published contract and vendor parity are first-class; neither is a whitelist

The published surface is **derived from the real publish chain** (`package.json#exports`
plus `tsconfig.build.json` `rootDir`/`outDir` mapping back to authored modules), never
from a directory name. `private: true` is not a delete licence, and finding an external
consumer is not a precondition for protection; `#87` D3 settled that. Conversely,
`pi.extensions`, `bin` and knip entries prove a module is an entry — they do **not**
blanket-protect every named export in it, which is why the entry surface still had to be
cleaned in S2-S4.

Being in the barrel is the *trigger*, never the exemption: an audited-or-not export on
the published surface that the ledger does not carry is `CONTRACT_SURFACE_EXPANSION`.
Widening the contract is a review decision recorded in `public-contract.json` with its
evidence (21 identities today; 0 expansions since the freeze).

Vendor findings (55 today, all under `src/vendor/pi-subagents/**`) are legal by
[ADR-001](ADR-001-vendoring.md): byte identity, the per-file provenance manifest and the
both-directions manifest guard are the evidence, and `manifest.vendorParity` names the
prefix plus its evidence and review trigger. There is no hand-maintained list of 55
finding rows, and the parity guard still fails any byte that bypasses the manifest.

Legal categories are *not* exceptions. Only dynamic entries, fixtures and special
compatibility belong in `exceptions.json`, each with owner, reason, evidence, review
trigger, applicable profiles and an executable probe (section 7).

Being legal is a statement about **evidence** (publication chain, parity), never about
which scan profiles a review covered; since `#102` the two are separate claims and both
are enforced. Every `public-contract.json` entry declares the profiles it was reviewed in,
and `manifest.vendorParity` declares one profile set per `modulePrefix` — the vendor class
is derived by prefix, so 55 identities are bound by one rule instead of 55 hand-written
entries. A legal identity reported in a profile its record does not declare is
`NEW_PROFILE` (identity, beyond, declared, classification) and is not counted as legal.
The machine report states the enforcement and the derivation of each side under
`policies.legalProfileCheck`, so a reader audits the policy from the report alone.

### 4. The actionable baseline only shrinks

`baseline/*.jsonl` carries actionable debt and nothing else. Two independent layers make
"only shrink" mean something the change itself cannot mint:

1. **Signed population.** `manifest.baselinePopulation` is a count *and* a digest over
   the canonical lines `identity|classification|profiles|owner`, sorted. Adding,
   removing, relabelling or re-profiling a line is `BASELINE_MUTATED` until the manifest
   is re-signed in the same change — so a brand-new finding cannot become "existing debt"
   by writing one JSON line next to the code. Reason text is deliberately outside the
   digest: rewording is not a ledger change.
2. **Committed-copy anchor.** The working ledger is compared with its copy at a commit
   that *predates* the change: `--baseline-ref`, else `PWS_EXPORT_BASELINE_REF`, else
   `git merge-base HEAD origin/main`. An identity present now and absent at the anchor is
   growth **even if the manifest was re-signed**; an identity that disappeared is allowed
   (that is the cleanup). An anchor that cannot be resolved or read is
   `BASELINE_ANCHOR_UNAVAILABLE` — after the initial freeze a clean pass without an upper
   bound would be a silent ratchet outage, so it is named instead of emulating a
   self-comparison against `HEAD`.

Bidirectional drift is named: a ledger line whose finding disappeared is
`STALE_BASELINE` (delete it in the same change); a ledger record with no legal category
is `UNCLASSIFIED_FINDING`, so "actionable = 0" can never be reached by relabelling.

Today the baseline is **empty** (0 lines, dry-set digest
`e3b0c44298fc1c14…`), so every new actionable identity is refused immediately; there is no
transitional cushion left to spend.

### 5. A reanchor is an explicit one-to-one claim

A rename or a file move is not a free pass. `reanchors.jsonl` must state the move
(`from`, `to`, owner, reason, before/after commits, evidence), and the claim must be
one-to-one (a repeated source or target, a chain or a cycle is `REANCHOR_INVALID`), move an
identity that is actually in the baseline (`REANCHOR_UNKNOWN_SOURCE`), be old-absent
(`REANCHOR_OLD_PRESENT`) and new-present (`REANCHOR_NEW_ABSENT`), preserve the issue kind,
not widen the reviewed profile set (`REANCHOR_PROFILE_EXPANSION`) and be **net-neutral**
(`REANCHOR_NET_INCREASE` / `REANCHOR_NET_DECREASE`; a net change skips the diff entirely
rather than classifying a broken ledger). Rename similarity may suggest a reanchor; it may
never apply one. Today there are 0 reanchors.

### 6. Input fingerprints, and re-freezing only under review

The ledger classifies *one specific measurement*. `manifest.inputs` binds the digests of
`package.json`, `package-lock.json`, `knip.json` and the three tsconfigs;
`commandFingerprint` binds the governed kinds, each profile's argv and the build contract;
`knipVersion` is pinned exactly (6.44.2). Any difference — a moved byte, a missing
declared input, an unbound `package.json`/`knip.json`, a different knip build — is
`CENSUS_INPUT_CHANGED` and the run stops classifying. Reporting the delta as "new
findings" would invite the one-click regenerate this ADR forbids.

`manifest.censusBuild` closes a measured reproducibility hole (`#100`): knip maps a
published target (`./dist/index.js`) back to its authored module only when the compiled
file exists, so the same commit measured `default=57` with `dist/` present and `75`
without. The ledger now declares *how the measurement tree is prepared* (`mode`,
`command`, `outputDir`, `requiredOutputs`, `reason`), the guard runs that preparation
before either profile, and the contract is part of `commandFingerprint`. `clean-build` is
**proven, not declared**: the guard plants a probe file in `outputDir` and requires the
command to remove it, and every required output must exist and be non-empty. A missing
contract, a failed build or a surviving probe is `CENSUS_BUILD_STATE_UNAVAILABLE` with
`diff: skipped` — no population is classified, and no fallback population is chosen. A
replay (`--replay`) records `build.status = "replayed"` because it measures captured
output.

A tool upgrade, an entry change or a scan-semantics change is a **reviewed re-freeze**,
recorded in `manifest.censusChange` and `census-change/**`: the base commit, the four
untouched raw reports with their sha256, the old/new populations, the reviewed additions
and removals, profile migrations, owner, reason and review trigger. The evidence digests
are re-checked (`CENSUS_CHANGE_EVIDENCE_CHANGED`), and the signature must agree with its
evidence in both directions *and* with the real growth since its own base commit
(`CENSUS_CHANGE_INCONSISTENT`). It is a review record, never a whitelist. The procedure is
fixed: pin the before and after commits, keep both raw outputs, three-way diff, sign
additions/removals/migrations — never regenerate and accept.

### 7. Exceptions are proven, not asserted

`exceptions.json` exists only for what a static census cannot see. Each entry binds an
identity, owner, reason, evidence, review trigger, profiles and a structured
`runtimeProbe`:

- `argv` is a program plus arguments (`argv[0]` must be `node`) and runs with
  `shell: false`, so a quoting/globbing string cannot be interpreted — the schema refuses
  a shell string by shape;
- `expectExit` is the exit status the probe must produce (a probe that ran but failed
  proves nothing), `timeout` is a bounded budget (1..600000 ms) so a hanging probe fails
  the gate instead of blocking CI;
- `consumers` is the exactly-registered consumer set, written in one of three
  **derivable** forms (`#102`): `package.json#scripts.<name>` for the string dynamic
  import the census cannot see; `package.json#pi.extensions.<index>` for the package's own
  extension route, which is the only legal way to name a `dist` consumer (the route is
  mapped back through `tsconfig.build.json` from `outDir` to `rootDir` and then along the
  module's re-export chain); and `file#<bin|tools|scripts>/<path>` for a first-party
  runtime file that imports or re-exports the symbol. `file#src/…` (the census body),
  `file#test/…` (not shipment evidence), `file#dist/…` (a build mirror of `src/`) and any
  unregistered root are `REGISTRY_SCHEMA_INVALID` with the grammar echoed back. The guard
  derives the real set from the tree every run and compares in both directions, which is
  what makes "delete just one of two equivalent consumers" fail by name; a derivation it
  cannot resolve fails closed with a reason rather than shrinking the set;
- the probe is **read-only by contract**. It proves a runtime path exists; it may not
  mutate the tree it is auditing, because the guard's own measurement would become
  untrustworthy.

Failures are named: `EXCEPTION_PROBE_FAILED` (could not start, timed out, wrong exit),
`STALE_EXCEPTION_CONSUMER` (registered set ≠ derived set, with `missing` and `extra`
reported), `STALE_EXCEPTION` (no finding left), `REGISTRY_EXCEPTION_INCOMPLETE`.
Today: 2 exceptions (the `catalogIndexScript` runtime path at its declaration and at its
barrel), both profiles, 2/2 probes passed, consumer sets exact.

### 8. `production-cascade` is derived, frozen and deliberately not legal

One measured fact needed a class of its own (`#101`): an export declared in a module the
production graph reaches whose *only* consumers are modules the same production profile
reports as **unused files**. `src/dedupe/**` and `src/lifecycle/**` are not addressable
through `package.json#exports`, `pi.extensions`, `bin` or a script, and `#100` refused to
manufacture entry roots for them. Two measured alternatives were rejected: rooting the two
barrels took `actionable` from 2 to 19 (an entry's own unused surface becomes findings),
and `includeEntryExports: false` hid 21 contract + 2 exception identities and *still* left
two actionable.

So the class is:

- **derived** — `consumers-graph.mjs` walks the shipped tree (`src/`, the
  `tsconfig.build.json` rootDir) every run; a test reference does not count, because
  ignoring test references is the reason the production profile exists;
- **verified** — every consumer must be reported as an unused file
  (`PRODUCTION_CASCADE_CONSUMER_SHIPPED` otherwise), an empty consumer set is
  `PRODUCTION_CASCADE_UNCONSUMED` (the negative control: an export nobody consumes can
  never be parked here), a changed set is `PRODUCTION_CASCADE_CONSUMER_MISMATCH`, and a
  record whose finding disappeared is `PRODUCTION_CASCADE_STALE`;
- **frozen** — the identity list is reviewed one exact `kind:module#symbol` at a time with
  a single owner/reason/review trigger; an identity that satisfies the derivation but is
  not enrolled is `PRODUCTION_CASCADE_EXPANSION`;
- **not legal** — the count ships as `summary.cascade` and is excluded from both `legal`
  and `actionable`, so "actionable = 0" is never a relabelling and the legal population
  (21 + 2 + 55 = 78) does not inflate.

Leaving the class is a normal reduction: make a consumer production-reachable (the record
is then refused and must be deleted) or delete the export. Today: 2 enrolled
(`src/predicates/digest.ts#sha256Hex` ← `src/dedupe/case-facts.ts`;
`src/scenario/compile/build.ts#buildScenarioPack` ← `src/dedupe/scan.ts`,
`src/lifecycle/candidate.ts`), 0 candidates.

### 9. Nine teeth, and a diagnostics contract that cannot hide the rest

A gate is only as good as the failures it can prove. Nine teeth, each a production-entry
control (the test harness drives `scripts/check-export-surface.mjs` as a real child
process and reads the machine report it wrote):

| # | Mutation | Named refusal |
| --- | --- | --- |
| 1 | an identity the ledger never declared | `NEW_FINDING` (identity + profile named) |
| 2 | a declared identity spreads into a second profile, `actionable` **or** legal | `NEW_PROFILE` (never `NEW_FINDING`; legal categories included since `#102`) |
| 3 | finding gone but the ledger line kept / record with no category | `STALE_BASELINE` / `UNCLASSIFIED_FINDING` |
| 4 | rename without a claim; an illegal claim; a legal claim | `NEW_FINDING`+`STALE_BASELINE`; `REANCHOR_*`; clean-pass |
| 5 | an unaudited export on the published surface; the audited enrolment | `CONTRACT_SURFACE_EXPANSION`; clean-pass |
| 6 | incomplete exception, broad glob, duplicate classification, extra/missing/unread shard | `REGISTRY_*` by name |
| 7 | tool not executable, unparseable/foreign JSON, moved input bytes | `CENSUS_TOOL_FAILURE` / `CENSUS_SCHEMA_INVALID` / `CENSUS_INPUT_CHANGED` |
| 8 | default profile fails | production still runs to completion; the last file, shard and finding are still found (no `break`, no first-N, no position sentinel) |
| 9 | clean ledger over both raw profiles, run twice | identical exit and identical output |

The diagnostic contract exists so that a refusal is actionable and a clean pass is not
ambiguous:

- every code is an **error** — this guard has no warnings, because a warning is a finding
  nobody has to fix; the code set is the contract (39 codes: `CENSUS_*`, `REGISTRY_*`,
  `CONTRACT_*`, `NEW_*`, `UNCLASSIFIED_*`, `STALE_*`, `BASELINE_*`, `CENSUS_CHANGE_*`,
  `REANCHOR_*`, `EXCEPTION_*`, `PRODUCTION_CASCADE_*`);
- a diagnostic carries the stable code, the logical identity, the profile, the
  classification, the file/symbol (or declaration) and an executable hint;
- ordering is deterministic (code, identity, profile, message) so two runs over the same
  inputs agree; the report is timestamp-free, and the *sorted population digest* — not the
  raw bytes, whose order knip does not guarantee — is the reproducible identity;
- the machine report keeps **every** finding and every diagnostic; the console prints a
  summary grouped by code plus the report path, and never a "first N" slice, so "nothing
  else was found" is distinguishable from "nothing else was printed";
- raw knip output and the normalised population are separate artifacts for CI and local
  recomputation.

## Consequences

Operating the gate:

```bash
npm run check:exports   # both profiles + ledger, writes .pi/artifacts/runs/export-surface/report.json
npm run gate            # the same guard, via check:deep
```

Reading a refusal: the stable code names the mechanism, the diagnostic names the identity
and profile, and the hint names the action. The operator-facing map — every code, its
meaning and the required edit — is [`config/export-surface/README.md`](../../config/export-surface/README.md).

- **shrink the baseline** — delete the finding and its ledger line in the same change,
  then re-sign `manifest.baselinePopulation`;
- **expand the contract** — add the identity to `public-contract.json` with the publish
  chain that publishes it; the barrel alone is not evidence;
- **move/rename** — record a one-to-one reanchor, or the diff fails on both sides;
- **upgrade knip / change entries / change the build contract** — treat it as a reviewed
  re-freeze: pin both commits, keep both raw reports, sign the diff;
- **add an exception** — dynamic-entry/fixture/compatibility only, with a read-only probe
  and the exact consumer set;
- **roll back** — source and ledger are one atomic change: reverting the code but keeping a
  "converged" ledger is refused by design.

## Current measured state

At the S5 baseline commit `c42377e20422969df98fd02788f10f7cc22424a0` (knip 6.44.2,
canonical clean build): `default=57`, `production=80`, union/findings `80`;
legal `78` (public contract 21 + exceptions 2 + vendor parity 55); production cascade `2`;
**actionable 0**, **unclassified 0**, baseline lines 0, reanchors 0, probes 2/2,
diagnostics 0. `npm run gate` = 1161 `node:test` cases + 4 `vitest` cases;
`npm run catalog:check` = 166 index rows over 118 documents.

Zero actionable is a *state*, not the contract: the contract is that every reported
identity has a reviewed home and that any new identity, new profile or moved input fails by
name.

## Alternatives rejected

| Alternative | Why rejected |
| --- | --- |
| Enable `exports,types` in `knip.json` and treat an empty report as done | Deletes the published contract and vendored parity; and a naked run cannot tell a new finding from a tool upgrade |
| A permanent "`--max-issues N`" tolerance | A global count is not a ratchet: it pays for new debt with old debt and hides the identity that moved |
| Delete all 443/446 findings | Only 70 were dead declarations; the rest are contract, parity, entry surface or scaffolding |
| Whole-directory or whole-barrel exemptions | `#87` D4 forbids blanket globs; `contracts/index` is a trigger, not an exemption |
| `includeEntryExports: false` to make the entry surface disappear | Measured: hides 21 contract + 2 exception identities and still leaves two actionable |
| Root the `src/dedupe`/`src/lifecycle` barrels as entries | Measured: actionable 2 → 19, and an entry's own unused surface becomes new findings |
| Auto-`--fix` or automatic reanchors from name similarity | Source and ledger changes are reviewed edits; similarity may suggest but never apply |
| Regenerate the ledger on every knip upgrade | Accepts a new population without a diff; the reviewed re-freeze exists to prevent exactly that |

## Enforced policies (`#102` closed two declared gaps)

`#96` closed with two policies *declared* rather than executed, and the pointer it left
(`policies.legalProfileCheck.deferredTo: "S5"`) named a documentation ticket that then
closed. `#102` executed both; neither is a gap any more, and their derivations are stated
here because that is what a reviewer has to be able to audit:

- **Legal categories are profile-checked** (`diff.mjs` runs `profilesBeyond` on both).
  Declared side: `public-contract.json#entries[].profiles` (one reviewed set per audited
  identity) and `manifest.json#vendorParity[].profiles` (one reviewed set per derived
  `modulePrefix`, so the parity class is bound by a rule instead of 55 entries). Refusal:
  `NEW_PROFILE` naming identity, beyond, declared and classification, counted as
  `summary.newProfile` and never as legal; a record without `profiles` is
  `REGISTRY_SCHEMA_INVALID`. The policy ships in every machine report as
  `policies.legalProfileCheck { enforced: true, code, checkedCategories, derivation }`.
- **The consumer grammar has three derivable forms** (section 7): the script dynamic
  import, the `pi.extensions` route mapped back through the build contract, and a
  first-party runtime file under `bin/`, `tools/` or `scripts/`. Every form is derived
  from the tree in both directions; an identifier outside the grammar — including the
  `src/`, `test/` and `dist/` roots — is refused with the grammar echoed.

## Declared gaps

- **The cascade class is frozen by review, not derived to zero.** Its two identities are
  re-reviewed on the triggers recorded in `manifest.productionCascade`; the class exists
  as long as the measured fact does.
