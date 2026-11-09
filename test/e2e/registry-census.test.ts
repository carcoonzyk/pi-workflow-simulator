import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { E2E_SCENARIO_ROOT } from "./harness.ts";
import {
  ERROR_LEGS,
  INVALID_ENTRY_SCENARIO,
  MISMATCH_LEG,
  OUTCOME_LEGS,
  REPEAT_KEY_CONTROL,
  UNSUPPORTED_LEGS,
  type Leg,
} from "./registry.ts";

/**
 * Census of the end-to-end leg domain (pi-workflow-simulator#23; WCN D2/D3).
 *
 * The registry is the single place a leg becomes part of the gate, so "which authored
 * modules under `scenarios/e2e/**` are registered" has to be reconciled in both
 * directions instead of trusted:
 *
 * - the domain is the tree, walked here at any depth, not a list re-typed next to the
 *   walk (the B5 census was rewritten for exactly this defect);
 * - a module the tree has and the registry does not is an unregistered leg - it would
 *   look authored and would never run;
 * - a registered path the tree does not have is a stale row.
 *
 * The three `definition.ts` modules are shared fixture code, not legs, and are
 * excluded by name; every other `.ts` is either a registered leg or the one declared
 * malformed fixture (`errors/invalid-entry-scenario.ts`, which the preflight refuses on
 * purpose and which is pinned by `INVALID_ENTRY_SCENARIO`).
 */
const SHARED_MODULES = new Set(["definition.ts"]);

function authoredModules(directory: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const absolute = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!entry.isFile() || extname(entry.name) !== ".ts" || SHARED_MODULES.has(entry.name)) continue;
      found.push(relative(directory, absolute).split("\\").join("/"));
    }
  };
  walk(directory);
  return found.sort();
}

/** Pure reconciliation so the negative controls can drive it without touching the tree. */
function censusFindings(registered: readonly string[], authored: readonly string[]): string[] {
  const known = new Set(registered);
  const present = new Set(authored);
  const missing = authored.filter((file) => !known.has(file)).map((file) => `${file}: unregistered leg module`);
  const stale = registered.filter((file) => !present.has(file)).map((file) => `${file}: registered but not under scenarios/e2e`);
  return [...missing, ...stale].sort();
}

const LEGS: readonly Leg[] = [...OUTCOME_LEGS, MISMATCH_LEG, ...UNSUPPORTED_LEGS, ...ERROR_LEGS, REPEAT_KEY_CONTROL];
const REGISTERED = LEGS.map((leg) => leg.file).sort();

test("every authored module under scenarios/e2e is registered exactly once", () => {
  assert.equal(new Set(REGISTERED).size, REGISTERED.length, "a leg registered twice would run twice");
  assert.deepEqual(
    censusFindings([...REGISTERED, INVALID_ENTRY_SCENARIO], authoredModules(E2E_SCENARIO_ROOT)),
    [],
    "the registry and the authored tree must describe the same domain",
  );
  assert.ok(REGISTERED.length >= 15, `the census must cover every leg, saw ${REGISTERED.length}`);
});

test("the domain is the tree, not a list: a leg at any depth and a stale row are both findings", () => {
  const authored = authoredModules(E2E_SCENARIO_ROOT);
  const withoutTimer = REGISTERED.filter((file) => file !== "unsupported/timer.ts");
  const missing = censusFindings([...withoutTimer, INVALID_ENTRY_SCENARIO], authored);
  assert.deepEqual(missing, ["unsupported/timer.ts: unregistered leg module"], "dropping a row must be red, not silent");

  const stale = censusFindings([...REGISTERED, INVALID_ENTRY_SCENARIO, "r7/ghost.ts"], authored);
  assert.deepEqual(stale, ["r7/ghost.ts: registered but not under scenarios/e2e"], "a row with no file is stale");

  const deeper = `${"r7/nested".replace("r7", "future")}/leg.ts`;
  assert.deepEqual(
    censusFindings([...REGISTERED, INVALID_ENTRY_SCENARIO], [...authored, deeper]),
    [`${deeper}: unregistered leg module`],
    "a module in a directory the registry never heard of is still counted",
  );
});
