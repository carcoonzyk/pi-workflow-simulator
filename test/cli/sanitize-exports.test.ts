import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as barrel from "../../src/cli/sanitize.ts";
import * as cli from "../../src/cli/index.ts";
import type { ParsedSanitize, SanitizeCommand, SanitizeIo, SanitizeResult } from "../../src/cli/sanitize.ts";

/**
 * Export-surface guard for the `sanitize` barrel (pi-workflow-simulator#27, narrowed
 * by the hard cutover in pi-workflow-simulator#68 item 4).
 *
 * The barrel holds nothing but re-exports; the implementation lives in
 * `src/cli/sanitize/{files,command,run,v2,types}.ts`. "The surface is exactly this and
 * nothing else" is measured in both directions, because a dropped export and an
 * invented one are the same failure: a consumer is describing a different module.
 *
 * The V1 half of this surface (policy builder, marker read-back) is **gone** - it
 * moved to `scripts/legacy/sanitize-report-v1.mjs`, which is not part of the package.
 * The list below is the proof that nothing of it leaked back in: a value export that
 * reappears reds this guard, and the retired names are asserted absent by name.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BARREL = join(ROOT, "src/cli/sanitize.ts");

/** Every value a consumer can take from `src/cli/sanitize.ts`, sorted. */
const VALUE_EXPORTS = [
  "LEGACY_REPORT_V1_SCRIPT",
  "REMOVED_FIELDS_FILE",
  "SANITIZED_REPORT_FILE",
  "SANITIZE_USAGE_TEXT",
  "parseSanitizeArgs",
  "runSanitizeCli",
  "sanitizeMain",
] as const;

/** Every type a consumer can take from `src/cli/sanitize.ts`, sorted. */
const TYPE_EXPORTS = ["ParsedSanitize", "SanitizeCommand", "SanitizeIo", "SanitizeResult"] as const;

/** The names the hard cutover removed; none of them may come back. */
const RETIRED_EXPORTS = [
  "FREE_TEXT_PARAM_KEYS",
  "SANITIZED_REPORT_VERSION",
  "SANITIZE_POLICIES",
  "buildSanitizedReport",
  "renderRemovedFields",
  "validateSanitizedReportV1",
] as const;

/**
 * Compile-time half of the type pin: one field per pinned name, so a type that stops
 * resolving from the barrel is a typecheck error and not just a diff in a list
 * somebody could "fix" by deleting a row.
 */
type BarrelTypeSurface = {
  readonly ParsedSanitize: ParsedSanitize;
  readonly SanitizeCommand: SanitizeCommand;
  readonly SanitizeIo: SanitizeIo;
  readonly SanitizeResult: SanitizeResult;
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
  for (const name of VALUE_EXPORTS) {
    assert.notEqual(barrel[name], undefined, name + " must still be a value export");
  }
});

test("no retired ReportV1 export can come back through the barrel", () => {
  for (const name of RETIRED_EXPORTS) {
    assert.equal(Object.hasOwn(barrel, name), false, name + " belonged to the ReportV1 policy, which is now scripts/legacy/ only");
  }
});

test("the barrel exposes exactly the pinned type surface", () => {
  const source = barrelSource();
  assert.deepEqual(declaredTypeExports(source), [...TYPE_EXPORTS]);
  assert.deepEqual([...TYPE_NAMES].sort(), [...TYPE_EXPORTS], "the compile-time map and the pinned list must not drift");
  // `export *` would let the surface grow without touching this guard.
  assert.equal((source.match(/^export \*/gmu) ?? []).length, 0, "a star re-export makes the pinned surface meaningless");
});

test("the barrel is a re-export list over the sanitize modules and declares nothing", () => {
  const source = barrelSource();
  assert.deepEqual(reExportSpecifiers(source), ["./sanitize/command.ts", "./sanitize/files.ts", "./sanitize/run.ts"]);
  const declarations = /^(?:export )?(?:async )?(?:function|const|let|class|interface) [A-Za-z_$]|^(?:export )?type [A-Za-z_$][A-Za-z0-9_$]* =/gmu;
  assert.deepEqual(source.match(declarations) ?? [], [], "the barrel must not declare anything of its own");
});

test("the CLI barrel still re-exports the same four sanitize names by identity", () => {
  for (const name of ["REMOVED_FIELDS_FILE", "SANITIZED_REPORT_FILE", "runSanitizeCli", "sanitizeMain"] as const) {
    assert.notEqual(cli[name], undefined, "src/cli/index.ts must still re-export " + name);
    assert.equal(cli[name], barrel[name], name + " must be the barrel's own value, not a re-implementation");
  }
});
