# Vendor manifest: pi-subagents compatibility source

This repository does not re-implement the pi-subagents workflow kernel. It
carries a fixed, auditable subset of upstream source and records every byte it
carries here (decision: `pi-workflow-simulator#7` section 1, size rule:
[ADR-001](decisions/ADR-001-vendoring.md)).

## Source identity

| Field | Value |
| --- | --- |
| Project | `pi-subagents` |
| Version | `v0.82.0` |
| Commit | `d85cc77024c745df19a84ed5b676ae2327331091` |
| License | MIT (text below) |
| Copyright | `Copyright (c) 2026 Nico Bailon` |
| Read-only local source | `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/参考/pi-subagents` |
| Vendored tree | `src/vendor/pi-subagents/` |
| Manifest entries | `src/vendor/manifest/*.json` (one file per upstream file) |

Identity was verified with `git rev-parse HEAD` and `git describe --tags` in the
read-only upstream checkout, not copied from prose. Note: the body of
`pi-workflow-simulator#11` prints a 37-character abbreviation
(`d85cc77024c745df19a84ed5b676ae2331091`); the authoritative value is the full
40-character commit above, as written in the `#7` Resolution and printed by git.

## Transformation rule

A vendored file may differ from upstream in exactly two *declared* regions: the
import header and the type projection. Local specifiers are rewritten so the file
resolves inside this repository (for example `./parallel-utils.ts` becomes a path
into the vendored tree). The rule is recorded per entry in `transformedRegion` and
nothing else may change:

- no reformatting, no reordering, no dead-code removal, no type rewrites;
- no semantic edits, no "small fixes" while copying;
- no dependency substitution beyond that header (runtime third-party code stays
  `acorn@8.18.0`, the same version upstream locks).

The header is also machine-checked, because it is one region the digests cannot
constrain: every declared header line must be a single `import` statement or
blank (`test/vendor/provenance.ts:headerProblems`). The line ends at the import's
terminating semicolon, so `import { X } from "./types.ts"; const injected = 1;`
is rejected rather than accepted as "a line that starts with import" (review
W-4). Without that rule a lane could park arbitrary capability bytes above the
first upstream line, and neither the digest nor the reconstruction would notice.

Each header specifier is resolved in the provenance layer, not left to module
resolution or `tsc` (pi-workflow-simulator#17 item 3):

- `./x` / `../x` must resolve to a path that a manifest entry registers with
  role `vendored`; a specifier that resolves anywhere else (including a file that
  exists but has no entry) fails with the resolved path in the message;
- `node:<name>` must be listed verbatim in `HEADER_BUILTINS`, a closed
  whitelist (today: `node:path`, the only builtin any committed header uses).
  `test/vendor/header-capability.test.ts` pins the list to the header census in
  both directions, so a dormant entry and an unlisted new import both fail;
- the bare spelling of a builtin (`child_process`, `fs`, `net`, `module`) is
  refused: Node resolves it too, and accepting it would let a header sidestep the
  whitelist by spelling the same module two ways;
- any other specifier must be the locked runtime dependency listed in
  `LOCKED_DEPENDENCIES`, which `test/vendor/projection-guard.test.ts` pins to
  `package.json`'s `dependencies` (`acorn@8.18.0`).

"Node resolves it" is deliberately **not** the predicate. It is true for
`node:child_process`, `node:http`, `node:net` and `node:module` as well, so
the first version of this rule handed the author of a header the whole host while
reporting green (review B1). Capability builtins are named in
`CAPABILITY_BUILTINS` and refused by name, so the failure says *host capability*
instead of only "not on the whitelist".

So a header cannot point at an unrecorded implementation even if the file is
present, and the failure is a provenance failure rather than a late typecheck
error.

### The same region is scanned twice, on purpose

The header is the only authored region of a vendored file, so it is also the only
place in that tree where capability bytes could hide from the AST guard
(`test/guards/dispatch-scanner.ts`), whose domain used to skip
`src/vendor/pi-subagents/**` wholesale. That exclusion is right about the
upstream *body* and wrong about the header, so the scanner now derives its domain
from the same manifest rule: `header=` lines are scanned as the header region,
and a `role: "authored"` entry is scanned as a whole file
(`test/guards/no-real-dispatch.test.ts` pins both the region census and the
finding). The two guards are independent — the provenance whitelist needs no
parser, the AST scan needs no upstream checkout — and each one alone turns a
`node:child_process` import in a real header red.

Keeping the body byte-identical is what makes an upstream upgrade a readable
diff instead of a review of a hand-rewritten kernel.

## Entry schema

Every upstream file gets one JSON file in `src/vendor/manifest/`:

```json
{
  "upstreamPath": "src/workflows/scripted-workflow.ts",
  "upstreamSha256": "<sha256 of the untouched upstream bytes>",
  "vendoredPath": "src/vendor/pi-subagents/workflows/scripted-workflow.ts",
  "transformedRegion": "verbatim",
  "vendoredSha256": "<sha256 of the bytes committed here>"
}
```

Rules enforced by `src/vendor/manifest.ts`:

- both digests are lowercase SHA-256 hex; both paths are non-empty;
- `vendoredPath` must start with `src/vendor/pi-subagents/` and be a normalized
  POSIX path — an entry cannot claim an authored file;
- one entry per vendored path (duplicates are rejected);
- `transformedRegion` is required even when the file is copied verbatim;
- `role` is `vendored` (default) or `authored`; an authored entry may not carry
  `upstreamPath`/`upstreamSha256` at all, and a vendored entry must carry both.

## `transformedRegion` grammar (A1, machine-checked)

`transformedRegion` is a canonical DSL, not prose: `test/vendor/provenance.ts`
parses it and **rebuilds the vendored bytes from the upstream file**, so an entry
that describes something the gate cannot apply fails the gate.

| Form | Meaning |
| --- | --- |
| `verbatim` | the vendored file is the upstream file, byte for byte |
| `extract lines=159-193` | the vendored file is the concatenation of those upstream line ranges (1-based, inclusive) |
| `extract header=2 lines=12-16,91-136` | as above, with a two-line import header added at the top; the header is the only authored bytes |
| `…;projection SingleResult@1279-1367 keep=index,workflowKey,…` | the slices are followed by one narrowed interface: the upstream declaration at that span, filtered to the named members, emitted in upstream order |
| `authored` | no upstream body exists (only the barrel); the entry must also be `"role": "authored"` |

### Type projections are derived, never read back (A1 + #17)

A projection is a *narrowed* upstream declaration: the vendored file needs a type
the kernel names without carrying the 40+ sibling types that declaration
references. Narrowing is an authored decision, so the rule states it explicitly:
each `;projection Name@from-to keep=m1,m2` clause names **one** upstream
declaration span and the exact member names retained from it. A single
cross-declaration span is not expressible, which is why `AgentConfig@137-270`
(the pre-#17 form, which actually covered three declarations) is a parse error.

`test/vendor/projection.ts` derives the expected block from upstream plus the
rule and compares it member line by member line. Nothing is taken from the
committed file — the old code rebuilt the expected bytes with
`projectSection(vendoredBytes)`, so any projection drift was self-consistent and
could not fail. What the derived comparison rejects:

| Drift | Detected as |
| --- | --- |
| a member added that upstream has elsewhere | `member "x" is not declared in Name@from-to` |
| a duplicate member line | `declares "x" more than once` |
| renamed member | missing + undeclared, both named |
| retyped member | `member "x" changed: upstream …, committed …` (optionality too) |
| reordered members | `members are reordered (upstream order: …)` |
| a runtime statement inside the body | `line "…" is not a member declaration` |
| a statement between/after declarations | `"…" is outside any projection declaration` |
| a changed declaration header (e.g. dropped `extends`) | `header drifted` |
| an undeclared extra declaration | `undeclared projection declaration "X"` |

Emission is canonical: declaration header line verbatim, the retained member
lines verbatim (upstream order, comments dropped), closing brace, one blank line
between declarations, marker first. The marker itself lists the declared spans,
so the file states which declarations it carries. Because the whole block is
derived, prose comments cannot live inside it; the rationale lives here and in
the commit trail instead.

A flattened view is allowed only by declaring *every* source declaration and its
inheritance explicitly: `AgentDiscoveryDiagnostic` used to inline
`ChainDiscoveryDiagnostic`'s members under a single span. It now keeps the
upstream `extends` line, and both spans
(`ChainDiscoveryDiagnostic@259-263`, `AgentDiscoveryDiagnostic@265-270`) are
declared, so each member is traceable to the declaration that owns it.

Why extractions exist: the kernel imports six sibling modules, and copying whole
files would drag in the extension runtime (agent discovery, launch preflight, host
command execution) that this repository must never carry. An extraction carries
only the named symbols, so "we did not take the executor" is a byte fact rather
than a promise.

While the read-only checkout is present, `test/vendor/vendor-provenance.test.ts`
compares every vendored byte against the baseline commit. The checkout's HEAD does
not have to remain at that commit: when the shared worktree has moved on,
`test/vendor/upstream.ts` materializes the baseline commit's blobs from the
checkout's git object store into
`/mnt/tmp/pi-workflow-simulator-upstream-<commit>` (with `.git/HEAD` pinning the
commit) and verifies against those immutable bytes. A checkout that does not carry
the baseline commit at all falls back to the recorded digests, so provenance
degrades to manifest anchoring — never to a silent pass, and never to following
whatever HEAD happens to be (`pi-workflow-simulator#106`).

The baseline commit and the expectations derived from its bytes are one paired
record: `test/vendor/baseline-pairing.test.ts` freezes the commit together with
the digests of the upstream-digest set, the declared projections, the reviewed
range goldens and the alias adapter identity. Changing either side alone (the
commit, or any expectation) fails that pairing line; `test/vendor/resolution-census.test.ts`
pins the modules that consume the baseline resolver.

### Current entries (A1)

| Vendored file | Rule | Why |
| --- | --- | --- |
| `workflows/scripted-workflow.ts` | `verbatim` | the kernel itself (2742 lines) |
| `agent-names.ts` | `extract header=1 lines=37,272-278,…;projection AgentConfig@137-201 …` | A2: agent-name resolution (`resolveAgentName`, `findBlockingAgentDiagnostic`, `suggestAgentName`, `formatAvailableAgentLines`) plus three narrowed declarations |
| `shared/edit-distance.ts` | `extract lines=1-15,17-24,26-33` | A2: `closestMatch`, carried as its own entry so the import target is a registered file |
| `runs/shared/parallel-utils.ts` | `extract lines=159-193` | `Semaphore`, `DEFAULT_GLOBAL_CONCURRENCY_LIMIT` |
| `runs/shared/host-step-status.ts` | `extract lines=20-20` | `HOST_STEP_MAX_COUNT` |
| `runs/shared/acceptance.ts` | `extract header=2 lines=171-204,226-237` | `parseGateInput`, `describeGateAcceptanceConflict` |
| `workflows/host-command.ts` | `extract header=2 lines=10-14,16-36,41-43,52-87` | params/result types and `normalizeWorkflowHostCommandParams` — **not** `executeWorkflowHostCommand` |
| `workflows/structured-workflow-scripts.ts` | `extract lines=34-38` | `isPlainRecord` |
| `workflows/workflow-resources.ts` | `extract header=2 lines=12-16,91-136` | `normalizeWorkflowArgs` and `MAX_ARGS_*` |
| `shared/types.ts` | `extract lines=34,38,51-81,138,142-145,168-182,1196-1206,1791-1795,1797-1805,1829-1831,1833-1842,1844-1860;projection SingleResult@1279-1367 keep=index,workflowKey,runId,agent,task,sessionName,context,exitCode,processSignal,detached,detachedReason,interrupted,timedOut,stopped,model,thinking,error,sessionFile,finalOutput,outputMode,savedOutputPath` | the type surface the kernel names; the span ends at the declaration's closing brace (1367), not mid-body |
| `index.ts` | `authored` | compatibility barrel; re-exports only |

### One TypeScript setting follows upstream, not this repository

The vendored kernel is compiled by the same `tsconfig.json` as authored code, and
three upstream call sites are incompatible with `exactOptionalPropertyTypes`
(they pass `undefined` for optional message/step fields). The kernel may not be
edited, so the flag is `false` in the baseline project; every other strictness
flag stays on. Re-enabling it there would require editing vendored bytes, which
ADR-001 forbids.

The baseline flag is tree-wide, so this section states the scope exactly instead
of claiming the relaxation is gone: `tsconfig.json` has
`exactOptionalPropertyTypes: false` for `src/**` and `test/**`, and that includes
authored modules that merely import the kernel.

`tsconfig.strict.json` extends the baseline, sets `exactOptionalPropertyTypes: true`
again and compiles every authored `src` module whose import graph is free of
vendored bytes - value *and* type-only edges alike, because a type-only import
still pulls the vendored file into the program. That is `src/contracts/**`, the
kernel-free half of `src/agents` (`digest.ts`, `frontmatter.ts`, `ordering.ts`,
`spawn-budget.ts`), `src/kernel/capabilities.ts` and `src/kernel/trace.ts`, the
kernel-free half of `src/preflight` (`compatibility.ts`, `scenario-module.ts`,
`target.ts`), the kernel-free half of `src/scenario` (`checks.ts`, `control.ts`,
`data.ts`, `errors.ts`, `launch-engine.ts`, `table.ts`, `types.ts`,
`verdict.ts`) and `src/vendor/manifest.ts`. On the test side it pins
`test/contracts/**`, `test/guards/**` and
`test/vendor/{projection,provenance,upstream}.ts`; the remaining `test/**`
modules stay in the baseline project next to the kernel they exercise, and this
document does not claim otherwise (review W-1: the earlier "entire kernel-free
authored surface" sentence was broader than the include list, which left
`src/agents/frontmatter.ts` - and five more modules - outside the program).
`npm run typecheck` runs both projects, so that surface keeps the strict
dimension while the verbatim kernel keeps its exception.

The residue is exactly the thirteen authored `src` modules whose import graph
reaches a vendored byte - `src/agents/{catalog,directories,index,name-error}.ts`,
`src/kernel/{index,launch-bridge,simulation-kernel}.ts`,
`src/preflight/{build-preflight,index,static-validation}.ts`,
`src/scenario/{index,projection,runner}.ts` - plus `test/kernel/**`,
`test/support`, `test/vendor/vendor-provenance.test.ts` and every other test
module that imports them. Those stay in the baseline project for two reasons that
cannot be worked around
without editing vendored bytes (ADR-001 forbids it): a program containing the
verbatim kernel fails the flag at three upstream call sites, and project
references would require declaration emit for the 2742-line verbatim module,
which `noEmit` + `allowImportingTsExtensions` rule out. This is a known constraint,
not a preference.

`test/guards/tsconfig-strictness.test.ts` pins the difference between the two
projects to that single flag, pins the exact include list (so it can neither
shrink silently nor absorb the kernel), fails if the strict project drops out of
the gate, and derives the strict/residue split from the real import graph in both
directions: a kernel-free `src` module outside the program fails, a kernel-bound
module inside it fails, and the residue must equal the pinned list. The scope
stated above is therefore a measurement rather than a claim.

## Completeness gate

`assertVendorManifestComplete()` reconciles **both directions** and throws with
every problem it found:

| Problem | Meaning |
| --- | --- |
| `vendored file has no manifest entry` | a file exists under `src/vendor/pi-subagents/**` without provenance |
| `manifest entry points at a missing vendored file` | stale entry or a file deleted without updating provenance |
| `vendored digest mismatch` | committed bytes drifted from the recorded digest |
| `duplicate manifest entry` | two entries claim the same vendored path |

The tree scan is a total census: every file under `src/vendor/pi-subagents/` is
visited, with no extension filter and no early exit, so a stray file cannot hide
behind a name the tooling does not recognise. Authored files outside that tree
(e.g. `src/contracts/`) need no entry — `test/guards/vendor-manifest.test.ts`
records that boundary explicitly.

`test/guards/vendor-manifest.test.ts` runs the same reconciliation against the
**repository root** (`vendorRoot()`), so `npm test` fails on a stale digest, a
missing entry or an unregistered file — not only inside fixtures. The bite-proof
beside it aims the same entry point at a tampered fixture root, so a gate that
stopped comparing digests would also stop failing its own proof.

`test/guards/no-real-dispatch.test.ts` covers the other half of the fact source
(which files actually exist under the vendored tree) and additionally refuses any
authored import of `pi-subagents`, `@earendil-works/*`, `node:child_process`,
`node:http(s)` or a network primitive.

## Adding a vendored file (A1 / A2 procedure)

1. Copy the upstream file into `src/vendor/pi-subagents/<path>`; change nothing
   except the import header.
2. `sha256sum` the untouched upstream file and the copied file.
3. Add `src/vendor/manifest/<name>.json` with the five fields above.
4. Run `npm test`; the manifest guard fails until the entry and the bytes agree.

Upgrading the baseline means explicitly comparing upstream files, re-copying,
re-recording digests and re-running the differential verification. The simulator
does not follow upstream commits automatically.

When an upstream declaration changes shape, the projection legs fail with the
declaration and member named; update the `keep=` list only if the narrowed
surface genuinely changes, then re-record `vendoredSha256`. A projection that no
longer matches its declared span is a re-vendor decision, not a formatting fix.

## The one authored adapter: alias canonicalization (A2, pi-workflow-simulator#16)

Exactly one behaviour in this repository is copied from upstream instead of carried
byte-for-byte: `canonicalAgentAliases` in `src/agents/frontmatter.ts`, the
normalization upstream applies to a parsed `aliases` list before name resolution.
Route B (decision: `pi-workflow-simulator#12` comment 8851) keeps it authored for a
mechanical reason, not a convenient one: the upstream declaration is module-private,
so carrying it would need an `export { normalizeAgentAliases };` statement inside
the vendored file, and this grammar has no channel for authored non-type bytes — the
header accepts imports and blank lines, the projection accepts members that exist
verbatim upstream. Extending the grammar for five lines was rejected, so the copy is
allowed **only** with the pinned identity and the differential below.

The identity has one source in code, `test/agents/upstream-alias-oracle.ts:ALIAS_ADAPTER`:

| Field | Value |
| --- | --- |
| Project | `pi-subagents` |
| Version | `v0.82.0` |
| Commit | `d85cc77024c745df19a84ed5b676ae2327331091` |
| File | `src/agents/agents.ts` |
| SHA-256 of that file | `98455d46a56551fad67982c6e02957321f05416bea211594347900aafef9090e` |
| Declaration | module-private `normalizeAgentAliases` (raw alias list, agent name), lines **725-729** inclusive |
| License | MIT (text below) — the adapter is a derived work of that declaration |

Because the rule is authored, its compatibility claim is behavioural, and the
behaviour is measured against upstream source rather than restated:

- `test/agents/alias-diff.test.ts` reads lines 725-729 out of the baseline checkout,
  compiles them and **executes** them. The expected value is upstream's own output;
  the rule is never re-implemented as an expectation. Cases cover undefined and empty
  input, trimming, blank removal, stable dedupe, the agent's own name, empty result →
  `undefined`, case sensitivity, and an `agentName` whose surrounding whitespace is
  *not* trimmed.
- `test/agents/alias-diff-negative.test.ts` proves the failing side: a missing
  checkout, a checkout that does not carry the baseline commit, drifted bytes, and a
  reshaped declaration each make the differential fail with the reason named. None
  of them skips, so a machine without the read-only checkout fails exactly the
  upstream-dependent tests on purpose while the rest of the suite keeps running.
- The same file pins the consumer: `src/agents/catalog.ts` routes parsed aliases
  through this adapter and nothing else, so canonicalization has one implementation.

Upgrading the baseline means replaying the differential by hand: update
`ALIAS_ADAPTER`, re-run both files, and record the new commit/version and the replay
in `pi-workflow-simulator#16`. The simulator never follows upstream commits
automatically, and this exception does not license any other authored copy of
vendored logic.

## MIT license (upstream, verbatim)

```text
MIT License

Copyright (c) 2026 Nico Bailon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The vendored code is a compatibility baseline, not a claim of upstream
endorsement: reports describe it as "compatible with this baseline". The authored
adapter described above is a derived work of the same upstream declaration and
carries the same MIT terms; it is never described as vendored bytes.
