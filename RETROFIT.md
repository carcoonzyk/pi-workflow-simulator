# RETROFIT — upgrade to this template standard

Align an old scaffold or a hand-maintained pi TS plugin with this template. The
recommended route is pi-ts-toolkit's `ts_extension(action: "retrofit", ...)` (it detects
the old and new manifest automatically and protects your edits with a hash comparison);
this checklist is for doing it by hand or for understanding what the tool does.

## 1. package.json alignment

- `type: "module"`, `engines.node: ">=24"`, and `keywords` includes `pi-package`;
- `exports: {".": "./dist/index.js"}` agrees with `pi.extensions: ["./dist"]`;
- keep `pi.skills: ["./skills"]` only when `skills/` exists and the plugin has a callable
  surface (registerTool / registerCommand); otherwise retrofit strips it automatically to
  prevent a dangling declaration (#20);
- `typebox` -> use `typebox`, and keep it in devDependencies only;
- `@earendil-works/pi-coding-agent` is installed in both peer and dev (peer
  `>=0.99.2 <2.0.0`, dev **`^1.0.0`** - the baseline is always 1.0 and does not roll back
  with the host);
- this project's devDeps: biome ^1.9, typescript 7.0.2, vitest ^3, @types/node 24.19.2,
  husky ^9, knip ^6, dpdm ^3; the host peer keeps the template's compatibility lower
  bound, and the development baseline is still ^1.0.0.

## 2. registerTool shape erratum (important)

The old two-argument template shape is obsolete. The current baseline
(pi-coding-agent 1.0.x) takes a single argument:

```ts
api.registerTool({
 name: "my_tool",
 label: "My Tool", // required
 description: "…",
 promptSnippet: "…", // optional
 parameters: Type.Object({ /* … */ }),
 async execute(toolCallId, params, signal, onUpdate, ctx) {
  return { content: [{ type: "text", text: "…" }], details: undefined };
 },
});
```

The return shape must be TextResult: `{content:[{type:"text",text}],details}`.

## 3. biome.json

Use the full schema path `https://biomejs.dev/schemas/latest/schema.json` (a bare domain
silently fails to resolve).

## 4. Husky v9 pre-commit

```sh
node scripts/check-format.mjs && npm run typecheck
```

The `prepare` script is `"prepare": "husky"` (v9 no longer uses `husky install`).
This project runs Biome only over the toolkit-owned configuration surface; business source,
tests and scenarios are constrained by the existing node:test, AST scans and dual
typecheck, and scenarios and inherited source are not auto-reformatted. The pre-commit hook
uses the same configuration check and dual typecheck; it does not auto-rewrite or
`git add -A`.

## 5. Gate ladder and CI

The scripts are fixed as build / check / test / check:deep / gate / prepare;
`.github/workflows/ci.yml` runs `npm run gate` (Node 24).
This package is `private: true` and is not published; release.yml has been deleted as a
native tombstone under that boundary and is not restored to automatic publishing.

> The dual-version type matrix (`check:version-matrix`), isolated runtime smoke
> (`check:runtime-smoke`) and out-of-the-box green check (`check:template-scaffold`) are
> currently **only inside the pi-ts-toolkit repository**; they are not distributed with the
> template - they need the `scripts/version-probe/*` probes and pull two versions of the
> dependencies on every run, a disproportionate cost for downstream plugins. Downstream
> plugins verify with the acceptance method of their own migration ticket; to adopt them,
> see the [pi-ts-toolkit `scripts/`](https://example.com/pi-ts-toolkit).
>
> The template **must not** carry devDeps it does not consume: `knip` reports an unused
> dependency and makes a new plugin red at `npm run gate` out of the box
> ([pi-ts-toolkit#25](https://example.com/pi-ts-toolkit/issues/25) BLOCKER 1). Before
> adding a dependency, confirm that `template/src` really imports it.

`knip.json` keeps files/dependencies/devDependencies/unlisted/unresolved/duplicates;
exports/types/nsExports/nsTypes/enumMembers are not in the default report: scenarios are
loaded dynamically by digest, and the public contract and kernel forwarding surface cannot
be replaced by static unused-export inference. This is not a proof of "no export defects";
new entry points are measured by the package-entry/toolkit tests, and dynamic scenarios are
reconciled against the 27-leg ledger and the CLI.

The standard toolkit-guard keeps the template's original bytes and is outside this
project's noUncheckedIndexedAccess compilation; `test/guards/toolkit-guard-integrity.test.ts`
checks both the pinned sha256 and the manifest inside the project gate, so tampering does
not have to wait for a separate ts_extension verify.

## 6. Manifest and security semantics

- New manifest: `.pi-ts-toolkit-manifest.json`, discriminator key `"toolkit": "pi-ts-toolkit"`;
- when an old `.pi-extension-toolkit-manifest.json` is found, its files hash is used as the
  user-edit baseline for the upgrade, and the old file is archived read-only in place;
- files you changed (current hash != recorded hash) are skipped by default and reported as
  conflict; pass `force:true` to confirm overwriting - it first backs up to
  `.pi-ts-toolkit-backup-<ts>/` and then writes;
- template files you deleted enter the tombstone (manifest `tombs` field) and are never
  revived by later upgrades; manually recreating a file of the same name clears it
  automatically (#16/#20).

### ⚠️ Manually editing the manifest's `files[].hash` destroys retrofit's overwrite protection

The **only** evidence retrofit has that "the baseline matches (pristine)" is the hash line
in the manifest. Once you refresh it to the **current disk content** (for example to make
verify stop reporting a files-hash drift), pristine no longer means "you did not change
it" - a non-dryRun retrofit will overwrite your real source with the template skeleton
(measured: the gate script was destroyed, a devDependency disappeared, and an import
pointed at a nonexistent file).

Because "the real baseline hash" and "the refreshed content hash" are indistinguishable
from local information, the tool cannot detect this afterwards, so refreshing must be an
**explicit operation**:

- to re-anchor the baseline, pass `refreshBaseline:true` - it aligns the tracked set with
  the current disk content and stamps `baselineRefreshedAt` on the manifest. It writes zero
  template files and does not take over files you dropped in by accident;
- after that, protected files **require `force:true`** to be overwritten (force still backs
  up to `.pi-ts-toolkit-backup-<ts>/` first);
- if the manifest does not yet carry the field but the retrofit report shows a "baseline
  not self-proven" warning (you refreshed the hashes), re-anchor with
  `refreshBaseline:true`, or pass an explicit `force:true`;
- retrofit keeps the field sticky (later upgrades do not quietly remove the gate).
