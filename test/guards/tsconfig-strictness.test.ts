import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Guardrail for the one relaxed TypeScript strictness flag (pi-workflow-simulator#13,
 * review W-6). The verbatim vendored kernel passes `undefined` to optional fields,
 * so the baseline project must relax `exactOptionalPropertyTypes`; the strict
 * project turns it back on for the whole kernel-free authored surface. Three things
 * can quietly go wrong, and all are checked here:
 *
 * 1. a second strictness flag gets relaxed because "the vendored file needed it";
 * 2. the strict project stops being part of the gate, so its assertions only run
 *    when somebody remembers them;
 * 3. the strict include list shrinks (or absorbs the verbatim kernel, which would
 *    fail the gate for a reason nobody declared).
 *
 * The scope claim in `docs/vendor-manifest.md` is deliberately *not* "the
 * relaxation is gone": `tsconfig.json` relaxes the flag for the whole tree, and
 * every module that imports a vendored byte stays in that baseline project.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

interface TsConfig {
  readonly compilerOptions?: Record<string, unknown>;
  readonly include?: readonly string[];
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(join(ROOT, relativePath), "utf8")) as T;
}

test("the strict project re-enables exactly the one flag the vendored kernel forces off", () => {
  const base = readJson<TsConfig>("tsconfig.json");
  const strict = readJson<TsConfig>("tsconfig.strict.json");
  const baseOptions = base.compilerOptions ?? {};
  const strictOptions = strict.compilerOptions ?? {};

  assert.equal(baseOptions.exactOptionalPropertyTypes, false, "the baseline relaxes the vendored flag");
  assert.equal(strictOptions.exactOptionalPropertyTypes, true, "the strict project turns it back on");
  assert.equal(baseOptions.strict, true);

  // tsconfig.strict.json extends the baseline, so its effective options are the
  // baseline plus its own overrides; any difference other than the vendored flag
  // is a strictness change nobody asked for.
  const effectiveStrict = { ...baseOptions, ...strictOptions };
  const differing = Object.keys(effectiveStrict).filter((key) => effectiveStrict[key] !== baseOptions[key]);
  assert.deepEqual(differing, ["exactOptionalPropertyTypes"], "a second relaxed strictness flag is how this setting rots");
});

test("the strict project covers the whole kernel-free authored surface", () => {
  const strict = readJson<TsConfig>("tsconfig.strict.json");
  // Pinned exactly: an addition is a claim change (and must be measured), a
  // removal is the surface quietly losing its strict dimension.
  assert.deepEqual(strict.include, [
    "src/contracts/**/*.ts",
    "src/preflight/**/*.ts",
    "test/contracts/**/*.ts",
    "src/vendor/manifest.ts",
    "test/guards/**/*.ts",
    "test/vendor/projection.ts",
    "test/vendor/provenance.ts",
    "test/vendor/upstream.ts",
  ]);
  // The claim is "kernel-free", so the list must not name the kernel or a module
  // that imports it: a program containing the verbatim kernel cannot compile with
  // the flag on (three upstream call sites), and letting one in would make the
  // gate fail for a reason this file does not declare.
  for (const pattern of strict.include) {
    assert.equal(
      /(?:^|\/)src\/kernel\/|pi-subagents|test\/kernel|test\/support/u.test(pattern),
      false,
      `${pattern} is on the kernel side of the boundary and cannot be strict`,
    );
  }
});

test("the strict project is wired into the typecheck gate", () => {
  const pkg = readJson<{ scripts?: Record<string, string> }>("package.json");
  const typecheck = pkg.scripts?.typecheck ?? "";
  assert.match(typecheck, /tsconfig\.strict\.json/u, "a strict project nobody runs proves nothing");
});

test("the relaxation is documented as a vendored constraint, not a preference", () => {
  const doc = readFileSync(join(ROOT, "docs/vendor-manifest.md"), "utf8");
  assert.match(doc, /exactOptionalPropertyTypes/u);
  assert.match(doc, /tsconfig\.strict\.json/u, "the doc must name where the strictness is restored");
});
