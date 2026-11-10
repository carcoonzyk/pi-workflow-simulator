import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as barrel from "../../src/cli/sanitize.ts";
import * as cli from "../../src/cli/index.ts";
import type {
  ParsedSanitize,
  SanitizeBuild,
  SanitizeBuildInput,
  SanitizeCommand,
  SanitizeIo,
  SanitizePolicy,
  SanitizeRemoval,
  SanitizeResult,
  SanitizedReportV1,
} from "../../src/cli/sanitize.ts";

/**
 * Export-surface guard for the `sanitize` barrel (lane C3,
 * pi-workflow-simulator#27).
 *
 * The refactor was size-only: `src/cli/sanitize.ts` holds nothing but re-exports
 * now and the implementation lives in `src/cli/sanitize/{policy,validate,command,run}.ts`,
 * while every consumer (`src/cli/index.ts`, `bin/pi-workflow-simulator.mjs`,
 * `test/cli/sanitize.test.ts`) keeps importing the same path and the same names.
 * "Nothing moved" is the claim, so it is measured in both directions instead of
 * trusted:
 *
 * - the runtime namespace must be exactly the pinned value list, so an export that
 *   silently disappears *or* one that quietly appears is red;
 * - the type-only clauses must be exactly the pinned type list, and every pinned
 *   type is also imported for real, so deleting a type breaks `npm run typecheck`
 *   even if somebody edits the array below;
 * - the barrel must re-export from the four modules and nothing else, and declare
 *   nothing of its own - that is the whole content of the word "barrel" here.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BARREL = join(ROOT, "src/cli/sanitize.ts");

/** Every value a consumer can take from `src/cli/sanitize.ts`, sorted. */
const VALUE_EXPORTS = [
  "FREE_TEXT_PARAM_KEYS",
  "REMOVED_FIELDS_FILE",
  "SANITIZED_REPORT_FILE",
  "SANITIZED_REPORT_VERSION",
  "SANITIZE_POLICIES",
  "SANITIZE_USAGE_TEXT",
  "buildSanitizedReport",
  "parseSanitizeArgs",
  "renderRemovedFields",
  "runSanitizeCli",
  "sanitizeMain",
  "validateSanitizedReportV1",
] as const;

/** Every type a consumer can take from `src/cli/sanitize.ts`, sorted. */
const TYPE_EXPORTS = [
  "ParsedSanitize",
  "SanitizeBuild",
  "SanitizeBuildInput",
  "SanitizeCommand",
  "SanitizeIo",
  "SanitizePolicy",
  "SanitizeRemoval",
  "SanitizeResult",
  "SanitizedReportV1",
] as const;

/**
 * Compile-time half of the type pin: one field per pinned name, so a type that
 * stops resolving from the barrel is a typecheck error and not just a diff in a
 * list somebody could "fix" by deleting a row.
 */
type BarrelTypeSurface = {
  readonly ParsedSanitize: ParsedSanitize;
  readonly SanitizeBuild: SanitizeBuild;
  readonly SanitizeBuildInput: SanitizeBuildInput;
  readonly SanitizeCommand: SanitizeCommand;
  readonly SanitizeIo: SanitizeIo;
  readonly SanitizePolicy: SanitizePolicy;
  readonly SanitizeRemoval: SanitizeRemoval;
  readonly SanitizeResult: SanitizeResult;
  readonly SanitizedReportV1: SanitizedReportV1;
};

/** The pinned names and the compile-time map must describe the same set. */
const TYPE_NAMES: readonly (keyof BarrelTypeSurface)[] = TYPE_EXPORTS;

function barrelSource(): string {
  return readFileSync(BARREL, "utf8");
}

/** The names inside `export type { ... } from` clauses, in source order. */
function declaredTypeExports(source: string): string[] {
  const names: string[] = [];
  for (const clause of source.matchAll(/export type \{([\s\S]*?)\} from/gu)) {
    for (const raw of (clause[1] ?? "").split(",")) {
      const name = raw.trim();
      if (name !== "") names.push(name);
    }
  }
  return names.sort();
}

/** The module specifiers the barrel re-exports from, deduplicated and sorted. */
function reExportSpecifiers(source: string): string[] {
  const specifiers = [...source.matchAll(/^export (?:type )?\{[^}]*\} from "([^"]+)";$/gmu)].map((match) => match[1] ?? "");
  return [...new Set(specifiers)].sort();
}

test("the barrel exposes exactly the pinned runtime surface", () => {
  assert.deepEqual([...Object.keys(barrel)].sort(), [...VALUE_EXPORTS]);
  // Both directions in one assertion: a dropped export and an invented one are the
  // same failure, because either way `src/cli/index.ts` is describing another module.
  for (const name of VALUE_EXPORTS) {
    assert.notEqual(barrel[name], undefined, `${name} must still be a value export`);
  }
});

test("the barrel exposes exactly the pinned type surface", () => {
  const source = barrelSource();
  assert.deepEqual(declaredTypeExports(source), [...TYPE_EXPORTS]);
  assert.deepEqual([...TYPE_NAMES].sort(), [...TYPE_EXPORTS], "the compile-time map and the pinned list must not drift");
  // `export *` would let the surface grow without touching this guard.
  assert.equal((source.match(/^export \*/gmu) ?? []).length, 0, "a star re-export makes the pinned surface meaningless");
});

test("the barrel is a re-export list over the four sanitize modules and declares nothing", () => {
  const source = barrelSource();
  assert.deepEqual(reExportSpecifiers(source), [
    "./sanitize/command.ts",
    "./sanitize/policy.ts",
    "./sanitize/run.ts",
    "./sanitize/validate.ts",
  ]);
  // No implementation may leak back into the barrel: the split is the point, and a
  // `const` or `function` here would be a second place for the module to live.
  const declarations = /^(?:export )?(?:async )?(?:function|const|let|class|interface) [A-Za-z_$]|^(?:export )?type [A-Za-z_$][A-Za-z0-9_$]* =/gmu;
  assert.deepEqual(source.match(declarations) ?? [], [], "the barrel must not declare anything of its own");
});

test("the CLI barrel still re-exports the same four sanitize names by identity", () => {
  // The path `src/cli/index.ts` consumers see is unchanged (pi-workflow-simulator#27):
  // same names, and the very same values, not copies of them.
  for (const name of ["REMOVED_FIELDS_FILE", "SANITIZED_REPORT_FILE", "runSanitizeCli", "sanitizeMain"] as const) {
    assert.notEqual(cli[name], undefined, `src/cli/index.ts must still re-export ${name}`);
    assert.equal(cli[name], barrel[name], `${name} must be the barrel's own value, not a re-implementation`);
  }
});
