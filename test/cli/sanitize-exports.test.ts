import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as barrel from "../../src/cli/sanitize.ts";
import { sanitizeMain as runSanitizeMain } from "../../src/cli/sanitize/run.ts";

/**
 * Export-surface guard for the `sanitize` barrel (pi-workflow-simulator#27, narrowed
 * by the hard cutover in pi-workflow-simulator#68 item 4 and by the R1 dead-edge wave
 * in pi-workflow-simulator#94).
 *
 * The barrel holds nothing but re-exports; the implementation lives in
 * `src/cli/sanitize/{files,command,run,v2,types}.ts`. "The surface is exactly this and
 * nothing else" is measured in both directions, because a dropped export and an
 * invented one are the same failure: a consumer is describing a different module.
 *
 * The V1 half of this surface (policy builder, marker read-back) is **gone** - it
 * moved to `scripts/legacy/sanitize-report-v1.mjs`, which is not part of the package.
 * The list below is the proof that nothing of it leaked back in.
 *
 * #94 narrowed the surface to the one name the product actually reaches: the CLI
 * dispatches `sanitize` through `sanitizeMain`, and nothing imported the six helper
 * values, the four types or the V1 pointer *from this barrel* any more - their
 * consumers read `./sanitize/{files,command,run,types}.ts` directly. Those names are
 * pinned **absent** here so a convenience re-export cannot silently come back.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BARREL = join(ROOT, "src/cli/sanitize.ts");

/** Every value a consumer can take from `src/cli/sanitize.ts`, sorted. */
const VALUE_EXPORTS = ["sanitizeMain"] as const;

/** Every type a consumer can take from `src/cli/sanitize.ts`; the barrel re-exports none. */
const TYPE_EXPORTS: readonly string[] = [];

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
 * Names #94 took off the barrel because their only consumers are the modules that
 * declare them (`src/cli/sanitize/{files,command,run,types}.ts`). Re-adding one is a
 * new unreviewed export surface, so the guard names them instead of trusting a count.
 */
const MOVED_TO_ORIGIN = [
  "LEGACY_REPORT_V1_SCRIPT",
  "REMOVED_FIELDS_FILE",
  "SANITIZED_REPORT_FILE",
  "SANITIZE_USAGE_TEXT",
  "parseSanitizeArgs",
  "runSanitizeCli",
] as const;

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

test("the one surviving value is the real subcommand entry, not a re-implementation", () => {
  // Identity, not presence: a barrel that grew its own wrapper would pass a
  // not-undefined check and still be a different function from the one the CLI runs.
  assert.equal(barrel.sanitizeMain, runSanitizeMain, "the barrel must forward the run module's own sanitizeMain");
});

test("no retired ReportV1 export can come back through the barrel", () => {
  for (const name of RETIRED_EXPORTS) {
    assert.equal(Object.hasOwn(barrel, name), false, name + " belonged to the ReportV1 policy, which is now scripts/legacy/ only");
 }
});

test("no helper #94 moved to its origin module can come back through the barrel", () => {
  for (const name of MOVED_TO_ORIGIN) {
    assert.equal(Object.hasOwn(barrel, name), false, name + " is read from src/cli/sanitize/*.ts directly; a barrel re-export would be an unreviewed surface");
 }
});

test("the barrel exposes exactly the pinned type surface", () => {
  const source = readFileSync(BARREL, "utf8");
  assert.deepEqual(declaredTypeExports(source), [...TYPE_EXPORTS]);
  // `export *` would let the surface grow without touching this guard.
  assert.equal((source.match(/^export \*/gmu) ?? []).length, 0, "a star re-export makes the pinned surface meaningless");
});

test("the barrel is a re-export list over the sanitize modules and declares nothing", () => {
  const source = readFileSync(BARREL, "utf8");
  assert.deepEqual(reExportSpecifiers(source), ["./sanitize/run.ts"]);
  const declarations = /^(?:export )?(?:async )?(?:function|const|let|class|interface) [A-Za-z_$]|^(?:export )?type [A-Za-z_$][A-Za-z0-9_$]* =/gmu;
  assert.deepEqual(source.match(declarations) ?? [], [], "the barrel must not declare anything of its own");
});
