# ADR-001: Vendor the upstream kernel verbatim instead of splitting it

- Status: Accepted
- Date: 2026-11-09
- Issue: `pi-workflow-simulator#11` (A0), design: `pi-workflow-simulator#7` section 1
- Deciders: user decision recorded in `#7`; implementation detail fixed here

## Context

`pi-workflow-simulator#7` decided that the simulator carries the validator, args
normalisation, `runWorkflowScript` kernel and read-only agent resolution from
pi-subagents `v0.82.0` / `d85cc77024c745df19a84ed5b676ae2327331091` into this
repository. The kernel file `src/workflows/scripted-workflow.ts` is 2742 lines
and imports sibling modules.

The project also fixes a size discipline: 300 lines is the baseline for authored
files, 300-500 is a warning band, and anything above 800 lines must be split into
sibling modules. Applied literally, that rule would force a rewrite of the
kernel into dozens of files — with no upstream counterpart to diff against.

## Decision

1. **Vendored files are copied verbatim.** The only permitted change is the
   import header (`src/vendor/manifest/*.json` records it per file as
   `transformedRegion`). Body bytes stay identical.
2. **Verbatim vendored files are exempt from the 300/500/800 split rule.**
   Byte identity is the audit property; splitting destroys it and turns every
   upgrade into a manual semantic merge.
3. **Authored code keeps the red line.** Everything outside
   `src/vendor/pi-subagents/**` follows 300/500/800 — including the A0 contract
   modules, which is why `report.ts` (types) and `report-validation.ts`
   (validator) are separate files with the validator re-exported from
   `report.ts`.
4. **Provenance is machine-checked, not asserted in prose.** Every vendored file
   needs a manifest entry with upstream path, upstream digest, vendored digest and
   the transformed region; `assertVendorManifestComplete()` reconciles the
   manifest against a total crawl of the vendored tree in both directions.
5. **No deep imports and no re-implementation.** The simulator never imports
   pi-subagents from `node_modules` or a sibling checkout at runtime, and never
   rewrites the kernel "while copying".

## Consequences

- An upstream upgrade is a readable per-file diff: compare digests, re-copy,
  re-record, re-run differential verification.
- Large vendored files stay large. Reviewers see them as opaque bytes unless
  they read upstream, which is exactly why the digest and the manifest exist.
- The size gate needs one documented exemption instead of silent exceptions:
  a vendored file over 800 lines is expected, an authored file over 800 lines is
  still a violation.
- A missing or drifting manifest entry fails `npm test`, so provenance cannot rot
  silently while the tree still compiles.

## Alternatives rejected

| Alternative | Why rejected |
| --- | --- |
| Split/reformat the kernel into ≤300-line files | Loses byte identity and makes every upstream diff a rewrite review; the design never authorised editing upstream semantics (`#7` section 1) |
| Deep import from the local pi-subagents checkout | Private, unexported contract; a silent break on any upstream refactor (`#5` research, section 4.3) |
| Re-implement validation/kernel locally | Explicitly forbidden: a hand-written validator masquerading as the official one destroys the evidence chain (`#7` section 1) |
| Copy without a manifest | Provenance becomes prose; drift and unstaged edits are undetectable (`#11` deliverable 4) |
