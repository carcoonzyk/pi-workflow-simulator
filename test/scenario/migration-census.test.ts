/**
 * Migration census (pi-workflow-simulator#63, review round 1 B1/E7).
 *
 * The R1-R8 carriers, the incident ledger and the legacy TypeScript tree have to
 * describe the same world from three sides. This file is the accounting: no orphan
 * carrier, no leg without a published document, no witness without a receipt, and
 * the five named specials each backed by the family that claims them.
 *
 * It is deliberately a *census over data*, not a re-run: the behavioural proof is
 * test/scenario/catalog-legs.test.ts (parity, assertion census, receipt reachability,
 * teeth rerun) and test/docs/incident-ledger.test.ts (27 live V2 runs + CLI parity).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_LEGS } from "../../docs/incidents/ledger.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CATALOG = join(ROOT, "scenarios", "catalog");

/** The migrated families, in corpus order: the eight R1-R8 families, then the two R9-R13 carriers. */
const FAMILIES = [
  "retry-context-continuity",
  "delivery-declaration-gate",
  "infra-fault-budget",
  "wave-closing-denominator",
  "interrupted-run-ledger",
  "concurrent-write-discipline",
  "verdict-line-authority",
  "review-loop-budget",
  // R9-R13 (pi-workflow-simulator#67): adding the family here widens the census to its 12
  // carriers instead of letting 25 legs name documents nobody claims.
  "round-loop-gating",
  "governed-lane-barrier",
] as const;

function documentsIn(family: string): readonly string[] {
  const found: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith(".scenario.json") || entry.name.endsWith(".pack.json")) found.push(path);
    }
  };
  visit(join(CATALOG, family));
  return found.sort();
}

test("every migrated carrier is referenced by the ledger, and every leg names a carrier", () => {
  const referenced = new Set(ALL_LEGS.map((leg) => leg.scenarioPath));
  const carriers = FAMILIES.flatMap((family) => documentsIn(family)).filter((path) => !path.includes("/witnesses/"));
  const relative = carriers.map((path) => path.slice(ROOT.length + 1));
  assert.deepEqual(
    relative.filter((path) => !referenced.has(path)),
    [],
    "a carrier nobody claims is an orphan: the ledger must register every migrated case",
  );
  assert.deepEqual(
    [...referenced].filter((path) => !relative.includes(path)),
    [],
    "a leg that names a non-carrier cannot be reproduced",
  );
});

test("every migrated family publishes at least one witness, and every witness has a receipt", () => {
  for (const family of FAMILIES) {
    const dir = join(CATALOG, family);
    const witnesses = existsSync(join(dir, "witnesses")) ? readdirSync(join(dir, "witnesses")).filter((name) => name.endsWith(".scenario.json")) : [];
    assert.equal(witnesses.length > 0, true, family + " publishes no witness, so its teeth prove nothing");
    const receipts = existsSync(join(dir, "teeth")) ? readdirSync(join(dir, "teeth")).filter((name) => name.endsWith(".json")) : [];
    assert.equal(receipts.length > 0, true, family + " publishes no receipt");
  }
});

test("the five named specials are carried by the family that claims them", () => {
  const specials: readonly { readonly check: string; readonly family: string; readonly mechanism: string }[] = [
    { check: "continuation-carries-completed-ledger", family: "interrupted-run-ledger", mechanism: "launch.task.json@1 last-marker read" },
    { check: "retry-carries-current-worker-output", family: "retry-context-continuity", mechanism: "ordered wildcard over the reviewer task" },
    { check: "review-text-is-the-declared-table-entry", family: "verdict-line-authority", mechanism: "launch.result@1 verbatim equality" },
    { check: "same-cwd-write-intervals-must-not-overlap", family: "concurrent-write-discipline", mechanism: "writes.no_overlap@1" },
    { check: "review-prompt-carries-executable-budget", family: "review-loop-budget", mechanism: "four-element prompt check" },
  ];
  for (const special of specials) {
    const carriers = documentsIn(special.family).filter((path) => !path.includes("/witnesses/"));
    const carried = carriers.some((path) => {
      const doc = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      const blocks = [(doc["checks"] as { name?: string }[] | undefined) ?? []];
      for (const entry of (doc["cases"] as Record<string, unknown>[] | undefined) ?? []) blocks.push((entry["checks"] as { name?: string }[]) ?? []);
      return blocks.some((checks) => checks.some((check) => check.name === special.check));
    });
    assert.equal(carried, true, special.family + " does not carry " + special.check + " (" + special.mechanism + ")");
  }
});

test("the predicates that had no catalog consumer before #63 now have one", () => {
  for (const predicate of ["launch.declarations@1", "writes.no_overlap@1", "launch.lifecycle@1", "run.execution@1"]) {
    const users = FAMILIES.flatMap((family) => documentsIn(family)).filter((path) => readFileSync(path, "utf8").includes('"' + predicate + '"'));
    assert.equal(users.length > 0, true, predicate + " has no published carrier, so nothing exercises it");
  }
});

test("no TypeScript scenario tree survives: R1-R15 and the shared helper are gone", () => {
  // C5 (pi-workflow-simulator#68) deleted the R9-R15 directories and the shared
  // evidence helper together with the module loader they were loaded by. The census
  // that used to say "shared stays for C3/C5" now says the opposite, because "stays"
  // was a promise about two lanes that have both closed.
  const scenarios = readdirSync(join(ROOT, "scenarios"));
  const legacy = scenarios.filter((name) => /^r[0-9]+(?:-|$)/u.test(name));
  assert.deepEqual(legacy, [], "no R-numbered TypeScript leg directory survives: " + legacy.join(", "));
  assert.equal(scenarios.includes("shared"), false, "scenarios/shared is gone with the legs that imported it");
  const sharedHelper = ["scenarios", "shared", "evidence.ts"].join("/");
  assert.equal(existsSync(join(ROOT, sharedHelper)), false, "the shared evidence helper is deleted, not merely unused");
  assert.equal(existsSync(join(ROOT, "scenarios", "fixtures")), false, "the frozen fixtures moved into the catalog (#38 comment 9655)");
});

test("the structural-guard audit names every retired test file and harness, and nothing else", () => {
  // Review round 0 blocker B1: the audit claimed to cover "every deleted test file"
  // while one retired file (r5-json-migration) had no section at all. A claim about
  // coverage is only checkable if the covered set is written down, so this census
  // pins both directions: every retired file has exactly one section, and the audit
  // does not invent a file that never existed.
  const audit = readFileSync(join(ROOT, "docs", "evidence", "C", "structural-guards.md"), "utf8");
  const documented = new Set<string>();
  for (const line of audit.split("\n")) {
    if (!line.startsWith("### ")) continue;
    for (const found of line.matchAll(/`(test\/[^`]+\.ts)`/gu)) documented.add(found[1] as string);
  }
  const RETIRED = [
    "test/scenario/r1-r2-harness.ts",
    "test/scenario/r1-r2-incidents.test.ts",
    "test/scenario/r3-r4-harness.ts",
    "test/scenario/r3-r4-truncation.test.ts",
    "test/scenario/r3-r4-wave-gate.test.ts",
    "test/scenario/r5-json-migration.test.ts",
    "test/scenario/r5-r6-harness.ts",
    "test/scenario/r5-r6-r5-incidents.test.ts",
    "test/scenario/r5-r6-r6-incidents.test.ts",
    "test/scenario/r7-verdict-line.test.ts",
    "test/scenario/r8-bounded-review.test.ts",
  ];
  assert.deepEqual([...documented].sort(), [...RETIRED].sort(), "the audit's per-file sections must be exactly the retired test files");
  for (const file of RETIRED) {
    assert.equal(existsSync(join(ROOT, file)), false, file + " is listed as retired but still exists");
  }
});

test("no test imports the legacy shared evidence helper any more", () => {
  // Assembled, so this file does not match its own search (the needle must not be a
  // literal the census can find in the census).
  const legacyShared = ["scenarios", "shared", "evidence.ts"].join("/");
  const offenders: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith(".ts") && readFileSync(path, "utf8").includes(legacyShared)) {
        offenders.push(path.slice(ROOT.length + 1));
      }
    }
  };
  visit(join(ROOT, "test"));
  assert.deepEqual(offenders, [], "these test files still depend on the legacy shared helper: " + offenders.join(", "));
});
