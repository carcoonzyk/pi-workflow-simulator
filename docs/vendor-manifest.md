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

A vendored file may differ from upstream in exactly one region: the import
header. Local specifiers are rewritten so the file resolves inside this
repository (for example `./parallel-utils.ts` becomes a path into the vendored
tree). The rule is recorded per entry in `transformedRegion` and nothing else may
change:

- no reformatting, no reordering, no dead-code removal, no type rewrites;
- no semantic edits, no "small fixes" while copying;
- no dependency substitution beyond that header (runtime third-party code stays
  `acorn@8.18.0`, the same version upstream locks).

Keeping the body byte-identical is what makes an upstream upgrade a readable
diff instead of a review of a hand-rewritten kernel.

## Entry schema

Every upstream file gets one JSON file in `src/vendor/manifest/`:

```json
{
  "upstreamPath": "src/workflows/scripted-workflow.ts",
  "upstreamSha256": "<sha256 of the untouched upstream bytes>",
  "vendoredPath": "src/vendor/pi-subagents/workflows/scripted-workflow.ts",
  "transformedRegion": "import header only: relative specifiers rewritten to src/vendor/pi-subagents/...",
  "vendoredSha256": "<sha256 of the bytes committed here>"
}
```

Rules enforced by `src/vendor/manifest.ts`:

- both digests are lowercase SHA-256 hex; both paths are non-empty;
- `vendoredPath` must start with `src/vendor/pi-subagents/` and be a normalized
  POSIX path — an entry cannot claim an authored file;
- one entry per vendored path (duplicates are rejected);
- `transformedRegion` is required even when the file is copied verbatim.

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
endorsement: reports describe it as "compatible with this baseline".
