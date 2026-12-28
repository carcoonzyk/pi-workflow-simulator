/**
 * The ledger carrier axis gate (pi-workflow-simulator#84).
 *
 * Two things are machine-checked, because both were only true in prose before this test
 * existed:
 *
 * 1. **the axis.** The carrier module is named by *what a leg is*
 *    (`entries/carriers.ts` / `PUBLISHED_CARRIER_LEGS`), not by the batch window it was
 *    authored in. A batch-window name is falsified by the next batch - that is exactly how
 *    #84 happened: R16/R17 landed inside `r9-r13.ts`, so the file name stopped describing
 *    its own contents. The assertions read the imported module's **export surface**
 *    (`Object.hasOwn` on the namespace), never file text: a comment that mentions a symbol
 *    is not a symbol. A module that fails to load is reported at the `existsSync` assert
 *    above the `import`, so a missing file reds on a named line instead of surfacing as an
 *    untyped module-resolution error.
 *
 * 2. **the visible set did not move.** The whole value of a pure rename is that every
 *    consumer sees the same 54 rows in the same order. The pre-refactor projection at
 *    `5590852` is frozen here twice - as the inline ordered id list and as the sha256 of
 *    the six-field projection (`id` / `scenarioPath` / `caseName` / `verdict` / `exitCode`
 *    / `targetSha256`) - so a reordered spread, a dropped row or a drifted field reds by
 *    name instead of silently becoming the new baseline.
 *
 * The retired names below are assembled from fragments on purpose: this file lives inside
 * the census domain it scans, and a contiguous needle would match its own assertion message,
 * making the census unfalsifiable.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { ALL_LEGS } from "../../docs/incidents/ledger.ts";
import type { LedgerLeg } from "../../docs/incidents/types.ts";

const REPO_ROOT = join(import.meta.dirname, "..", "..");
const ENTRIES_DIR = join(REPO_ROOT, "docs", "incidents", "entries");
const CARRIER_MODULE = join(ENTRIES_DIR, "carriers.ts");
const LEGACY_MODULE = join(ENTRIES_DIR, "r9" + "-r13.ts");
const ENTRY_INDEX = join(ENTRIES_DIR, "index.ts");

/** Names this ticket retires (Q1=C1). Split so this file cannot match itself. */
const RETIRED_EXPORT = "R9" + "_R13" + "_LEGS";
const RETIRED_MODULE_STEM = "entries/" + "r9-" + "r13";

/** Roots that may name a carrier module (docs = production, the rest = its guards). */
const CENSUS_ROOTS: readonly string[] = ["docs", "test", "tools", "scripts"];
const CENSUS_SUFFIXES: readonly string[] = [".ts", ".mts", ".cts", ".mjs", ".cjs", ".js", ".json", ".md"];

/**
 * Anchor files that must appear in the census domain. If the walker ever stops descending,
 * the census would trivially pass; these names make that failure loud instead of silent.
 */
const CENSUS_ANCHORS: readonly string[] = [
  "docs/incidents/ledger.ts",
  "docs/incidents/entries/index.ts",
  "docs/incidents/entries/shared.ts",
  "test/docs/ledger-carrier-axis.test.ts",
  "scripts/check-format.mjs",
];

function walk(absDir: string, out: string[]): void {
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    const absChild = join(absDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "artifacts") continue;
      walk(absChild, out);
    } else if (entry.isFile() && CENSUS_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))) {
      out.push(relative(REPO_ROOT, absChild).split(sep).join("/"));
    }
  }
}

/** Every text file under {@link CENSUS_ROOTS}, repo-relative POSIX, sorted. */
function censusFiles(): string[] {
  const found: string[] = [];
  for (const root of CENSUS_ROOTS) {
    const absRoot = join(REPO_ROOT, root);
    assert.equal(existsSync(absRoot), true, "census root " + root + "/ is missing from " + REPO_ROOT);
    walk(absRoot, found);
  }
  return found.sort();
}

/**
 * Load the carrier module, asserting its existence first so a missing file reds on this
 * named line instead of surfacing as an anonymous module-resolution failure.
 *
 * The specifier is a **literal**: the repository's computed-import census
 * (`test/checks/predicates-census.test.ts`) allows a non-literal import expression only at an
 * exact registered source text, so a computed one here would be a finding. A literal keeps the
 * import statically resolvable while still letting the existence assert run first.
 */
async function importCarriers(): Promise<Record<string, unknown>> {
  assert.equal(
    existsSync(CARRIER_MODULE),
    true,
    "missing module: docs/incidents/entries/carriers.ts (Q1=C1 renamed it off the batch window)",
  );
  return (await import("../../docs/incidents/entries/carriers.ts")) as unknown as Record<string, unknown>;
}

/** Load the entries barrel, same literal-specifier rule. */
async function importEntryIndex(): Promise<Record<string, unknown>> {
  assert.equal(existsSync(ENTRY_INDEX), true, "missing module: docs/incidents/entries/index.ts");
  return (await import("../../docs/incidents/entries/index.ts")) as unknown as Record<string, unknown>;
}

const FROZEN_LEG_IDS: readonly string[] = [
  "defect-retry-loses-context",
  "fix-retry-carries-context",
  "defect-undelivered-counted-as-passed",
  "fix-undelivered-not-counted",
  "control-delivered-still-passes",
  "defect-truncation-burns-round",
  "fix-truncation-is-infra",
  "control-timeout-already-infra",
  "defect-wrong-denominator",
  "fix-denominator-excludes-skipped",
  "stop-ledger",
  "stop-no-ledger",
  "timeout-ledger",
  "timeout-no-ledger",
  "same-cwd-overlap",
  "different-cwd",
  "read-only-overlap",
  "serial-same-cwd",
  "defect-verdict-quoted-fail",
  "fix-verdict-line-only",
  "control-quoted-pass",
  "control-conflicting-lines",
  "control-decorated-verdict-line",
  "control-missing-verdict",
  "defect-prompt-budget-missing",
  "fix-bounded-rounds-exhausted",
  "control-pass-first-round",
  "r9-clean-pass",
  "r9-block-not-last",
  "r9-fail-then-pass",
  "r9-fake-pass",
  "r9-harness-trailer",
  "r9-integration-state-line",
  "r9-negated-contradiction",
  "r9-oracle-continue",
  "r9-oracle-stop",
  "r9-preflight-blocked-does-not-wedge",
  "r9-preflight-unparsed-proceeds",
  "r9-stall",
  "r9-verdict-frontmatter",
  "r9-resume-rounds",
  "r10-clean-pass",
  "r10-review-fail-then-pass",
  "r10-clean-pass-r1",
  "r10-worker-fails-barrier",
  "r11-549-clean-pass",
  "r12-548-clean-pass",
  "r12-bounded-rounds-r3",
  "r13-553-clean-pass",
  "r13-553-hardening-r1",
  "r13-553-resume-guard-r2",
  "r13-553-worker-fails-barrier",
  "r16-a557-clean-pass",
  "r17-a558-clean-pass",
];

/** sha256 of `JSON.stringify` of the six-field projection of `ALL_LEGS` at `5590852`. */
const FROZEN_PROJECTION_SHA256 = "be49befae2aec78e2acf59ae8357d4d86394edb474f1b4dae48f4795e420e63d";

interface ProjectedLeg {
  readonly id: string;
  readonly scenarioPath: string;
  readonly caseName: string | null;
  readonly verdict: string;
  readonly exitCode: number;
  readonly targetSha256: string;
}

/** The frozen six-field projection: exactly the fields whose drift the digest covers. */
function projectionOf(legs: readonly LedgerLeg[]): ProjectedLeg[] {
  return legs.map((leg) => ({
    id: leg.id,
    scenarioPath: leg.scenarioPath,
    caseName: leg.caseName === undefined ? null : leg.caseName,
    verdict: leg.verdict,
    exitCode: leg.exitCode,
    targetSha256: leg.targetSha256,
  }));
}

test("the carrier module is named by source kind, not by the batch window it was authored in", async () => {
  assert.equal(
    existsSync(CARRIER_MODULE),
    true,
    "docs/incidents/entries/carriers.ts must exist (Q1=C1 renamed the module off the batch window)",
  );
  assert.equal(
    existsSync(LEGACY_MODULE),
    false,
    "docs/incidents/" + RETIRED_MODULE_STEM + ".ts must be gone: the rename is a git mv, not a copy",
  );

  const carriers = await importCarriers();
  assert.equal(
    Object.hasOwn(carriers, "PUBLISHED_CARRIER_LEGS"),
    true,
    "carriers.ts must export PUBLISHED_CARRIER_LEGS (no batch-window alias is kept)",
  );
  assert.equal(Object.hasOwn(carriers, RETIRED_EXPORT), false, "carriers.ts must not keep " + RETIRED_EXPORT);
  const legs = carriers["PUBLISHED_CARRIER_LEGS"] as readonly LedgerLeg[];
  assert.equal(legs.length, 27, "PUBLISHED_CARRIER_LEGS must carry the 27 published carrier legs");
});

test("entries/index.ts exports INCIDENTS and no second ALL_LEGS fact source", async () => {
  const entries = await importEntryIndex();
  assert.equal(
    Object.hasOwn(entries, "ALL_LEGS"),
    false,
    "entries/index.ts must not re-export a R1-R8-only ALL_LEGS: it shadows ledger.ts's 54-row ALL_LEGS by name (Q2=E1)",
  );
  assert.equal(Object.hasOwn(entries, "INCIDENTS"), true, "entries/index.ts must keep exporting INCIDENTS");
  const incidents = entries["INCIDENTS"] as readonly { readonly legs: readonly LedgerLeg[] }[];
  assert.equal(incidents.length, 8, "INCIDENTS must still carry the eight corpus batches R1-R8");
});

test("no source under docs/ test/ tools/ scripts/ still names the retired carrier module or export", () => {
  const files = censusFiles();
  for (const anchor of CENSUS_ANCHORS) {
    assert.equal(files.includes(anchor), true, "census domain lost " + anchor + " (walker stopped descending?)");
  }
  const offenders: string[] = [];
  for (const relPath of files) {
    const text = readFileSync(join(REPO_ROOT, relPath), "utf8");
    if (text.includes(RETIRED_EXPORT)) offenders.push(relPath + " : " + RETIRED_EXPORT);
    if (text.includes(RETIRED_MODULE_STEM)) offenders.push(relPath + " : " + RETIRED_MODULE_STEM);
  }
  assert.deepEqual(offenders, [], "residual references to the retired carrier names: " + offenders.join(", "));
});

test("ALL_LEGS still carries the pre-refactor rows in the pre-refactor order", () => {
  assert.equal(
    ALL_LEGS.length,
    FROZEN_LEG_IDS.length,
    "ALL_LEGS row count changed from the frozen " + FROZEN_LEG_IDS.length + " rows",
  );
  assert.deepEqual(
    ALL_LEGS.map((leg) => leg.id),
    FROZEN_LEG_IDS,
    "ALL_LEGS id order drifted from the pre-refactor (5590852) order",
  );
  const projection = projectionOf(ALL_LEGS);
  const digest = createHash("sha256").update(JSON.stringify(projection), "utf8").digest("hex");
  assert.equal(
    digest,
    FROZEN_PROJECTION_SHA256,
    "the six-field projection of ALL_LEGS changed (id/scenarioPath/caseName/verdict/exitCode/targetSha256)",
  );
  const uniqueIds = new Set(projection.map((leg) => leg.id));
  assert.equal(uniqueIds.size, FROZEN_LEG_IDS.length, "leg ids must stay unique");
});

test("the ledger spreads carriers.ts's own rows (element identity, not a re-typed copy)", async () => {
  const carriers = await importCarriers();
  const legs = carriers["PUBLISHED_CARRIER_LEGS"] as readonly LedgerLeg[];
  assert.equal(legs.length, 27, "carriers.ts must still export 27 legs");
  assert.deepEqual(
    projectionOf(ALL_LEGS.slice(ALL_LEGS.length - legs.length)),
    projectionOf(legs),
    "ledger.ts must spread carriers.ts's PUBLISHED_CARRIER_LEGS as-is; the visible tail drifted",
  );
  // The projection check above only catches *drift*. A hand-copied second list with the same
  // values - `...PUBLISHED_CARRIER_LEGS.map((leg) => ({ ...leg }))` - passes it untouched, so
  // that assertion cannot tell a spread from a re-typed copy. Reference identity is exactly
  // what separates the two, so every one of the 27 tail positions is compared with
  // `strictEqual` (not just the first and last): the ledger must hold the very objects the
  // carrier module exports.
  const tail = ALL_LEGS.slice(ALL_LEGS.length - legs.length);
  assert.equal(tail.length, legs.length, "the carrier tail must keep the same row count as the export");
  for (const [index, leg] of legs.entries()) {
    assert.strictEqual(
      tail[index],
      leg,
      "ALL_LEGS tail position " + index + " (" + leg.id + ") must be the very object reference " +
        "carriers.ts exports; a value-equal copy means the ledger re-types its carrier rows instead of spreading them",
    );
  }
});
