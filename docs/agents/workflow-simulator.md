# workflow-simulator — Agent Manual (L3 lazy-loaded)

> This manual is for an agent that needs to operate the plugin in depth. For the platform
> overview see [README](../../README.md).
> This package ships no bundled skill; the full usage boundary is in [USAGE](../USAGE.md).

## Capability overview

| Tool | Trigger | Key parameters |
| --- | --- | --- |
| simulate_workflow | Fake Launch simulation of an unmodified script against a declared scenario | `scenario`: absolute path; optional `context.cwd` |

## Operating guide

### Verify plugin health

```bash
cd <project directory>
npm run gate   # build -> check -> test -> check:deep; all green means healthy
```

`npm run build` runs before the tests so that both the native node:test build-entry probe
and the Vitest toolkit guard inspect the latest dist. The guard verifies that dist loads,
that `pi.extensions` and `exports` agree, and that the tool parameters are an object at
the top level.

## Conventions

- The real registration surface stays in `src/extension/`; `src/index.ts` only forwards the
  extension and the public contracts.
- `tsconfig.build.json` uses `rewriteRelativeImportExtensions`, which only rewrites the
  build output and leaves the source untouched.
- The template-owned `test/toolkit-guard.test.ts` stays outside the project's
  `noUncheckedIndexedAccess` compilation, keeps the template bytes, and has its runtime
  semantics checked by Vitest; node:test and ts_extension check the bytes and the manifest
  respectively.
- New tools follow the single-argument
  `registerTool({name,label,description,promptSnippet?,parameters,execute})` shape;
  `label` is required, and the return shape is TextResult.
- Secrets come from environment variables and are never written to any file.

## Troubleshooting

| Symptom | Remedy |
| --- | --- |
| A tool does not appear after loading | Check that `pi.extensions` and `exports` in `package.json` agree, and that `npm run build` produced dist |
| The gate is red | Read the specific build/check/test/check:deep failure first; a simulation verdict or a report file is not a substitute for a green gate |
