/**
 * The R14/R15 published-carrier table (lane C1 pi-workflow-simulator#64; made
 * TypeScript-free by C5, pi-workflow-simulator#68 item 5).
 *
 * C1 migrated 30 frozen legs into 8 carrier documents and proved each one reproduced
 * its TypeScript leg on four axes. **The TypeScript side is now gone** (C5 deleted
 * `scenarios/r14-wayfinder-loop` and `scenarios/r15-delivery`), so this
 * file no longer requires a module or re-binds a digest at run time. What it keeps:
 *
 * - **the expectation list**: which carrier document and case each frozen leg became,
 *   so `reconcile()` can compare it with the documents that ship, in both directions;
 * - the JSON-only accessors the teeth/provenance tests need (`carrierDocument`,
 *   `caseOf`, `carrierTarget`, `teethControlOf`, `witnessTarget`, `packagePath`);
 * - `authoredAt`, the machine-readable authoring anchor class, which the provenance
 *   guard compares against `provenance/<carrier>.json` (#69's two evidence chains).
 *
 * ## What retired with the modules, and where it went
 *
 * | retired here | replaced by |
 * | --- | --- |
 * | `runTsLeg` + the 30-leg four-axis differential (`r14-r15-pack-migration.test.ts`) | `test/scenario/catalog-corpus-replay.test.ts`: every published case re-runs and must land on its own declared verdict and failure set - every R14/R15 leg included |
 * | the #69 authoring-time replay (`r14-r15-pack-authoring.test.ts`, which re-bound the frozen `6dd0d016…` bytes per leg) | the frozen record (`docs/evidence/C/r14-r15-migration.md` §2: 17/17 legs equal) + the per-carrier `provenance/*.json` `authoring.sha256`/`recoverable` fields, which `r14-r15-pack-provenance.ts` guards. A replay needs the deleted module, so this is a **dropped invariant**, stated in `docs/evidence/C/structural-guards-c5.md` |
 * | `census`/`tsNameOf`/`mappedFailure` (TS assertion ↔ JSON check) | the frozen differential record; the TS names no longer exist to census |
 * | `reconcileDirectory` (TS files ↔ table) | `reconcile()` below (catalog documents ↔ this table) |
 *
 * ## The frontier target anchor
 *
 * Two carriers were authored against a digest that later moved on (12 R14 legs at
 * `6dd0d016…`, pinned at `7cde1786…`; 13 R15 legs at `6d1af38f…`, pinned at
 * `be697301…`). Contract #44 §Q5 forbids an automatic re-anchor, so the anchors stay
 * recorded, machine-readably, in `provenance/<carrier>.json`.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentFile } from "../agents/fixtures.ts";
import { createLocator, scanCandidates, scanCatalog } from "../../src/lifecycle/locator.ts";
import type { ScenarioLocator, TeethTarget } from "../../src/lifecycle/types.ts";
import { runJsonScenarioCase, type RanScenarioCase, type RunJsonScenarioOutcome } from "../../src/scenario/run-json-case.ts";
import { sha256Bytes } from "../../src/vendor/manifest.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SCENARIO_ROOT = join(ROOT, "scenarios");
export const FAMILY = "workflow-verdict-routing";
export const CATALOG_ROOT = join(SCENARIO_ROOT, "catalog", FAMILY);
export const CANDIDATES_ROOT = join(SCENARIO_ROOT, "candidates");

export type CarrierName =
  | "wayfinder-a552"
  | "wayfinder-a554"
  | "wayfinder-a554-r3-converge"
  | "wayfinder-a554-verify"
  | "wayfinder-a555"
  | "wayfinder-a561"
  | "wayfinder-a562"
  | "wayfinder-a559"
  | "wayfinder-a563"
  | "delivery";

/**
 * Where a leg's authoring-time digest is recorded. It is an expectation of this
 * table, not a copy of the metadata: the guards compare the carrier's provenance
 * document against it, so a metadata edit cannot move both sides at once.
 *
 * - `frozen-fixture`: the authoring bytes are recoverable and frozen under test/;
 * - `ts-module`: the legacy module recorded the digest, the bytes are gone;
 * - `pinned`: the leg was authored against the bytes the carrier pins.
 */
export type AuthoringRecord = "frozen-fixture" | "ts-module" | "pinned";

interface LegSpec {
  readonly carrier: CarrierName;
  readonly caseName: string;
  readonly document: string;
  readonly isPack: boolean;
  readonly authoredAt: AuthoringRecord;
}

const A552 = { carrier: "wayfinder-a552", document: "wayfinder-a552.pack.json", isPack: true, authoredAt: "frozen-fixture" } as const;
const LM = { carrier: "delivery", document: "delivery.pack.json", isPack: true, authoredAt: "ts-module" } as const;

const SPECS: readonly LegSpec[] = [
  ...["clean-pass", "fail-then-repair-pass", "harness-trailer", "negated-contradiction", "oracle-ruling-carried", "oracle-stop", "slug-change-continues", "stall-identity", "task-shape-and-paths", "worker-false-shape", "worker-throws"].map((name) => ({ ...A552, caseName: name })),
  {
    carrier: "wayfinder-a554",
    caseName: "wayfinder-a554",
    document: "wayfinder-a554.scenario.json",
    isPack: false,
    authoredAt: "frozen-fixture",
  },
  // The five legs frozen by pi-workflow-simulator#71 (ruling comment 9694). Their
  // args differ from every other R14 leg, so contract #43 section 1 gives each its
  // own carrier document: one leg, one shared target/args/context binding.
  ...([
    { carrier: "wayfinder-a554-r3-converge" },
    { carrier: "wayfinder-a554-verify" },
    { carrier: "wayfinder-a555" },
    { carrier: "wayfinder-a561" },
    { carrier: "wayfinder-a562" },
  ] as const).map((entry) => ({
    carrier: entry.carrier,
    caseName: entry.carrier,
    document: entry.carrier + ".scenario.json",
    isPack: false,
    authoredAt: "pinned" as const,
  })),
  // The two late R14 legs (pi-workflow-simulator#76). `main` 17b8cd0 added them on top of
  // the five above and #68 then deleted the module tree, so a merge of `main` would have
  // dropped their criteria silently. Both were authored at the pinned digest, so they are
  // not re-anchored and `RE_ANCHORED_LEGS` does not count them; the frozen statement of
  // what the retired modules said lives in `test/scenario/late-r14-legs.ts`.
  ...(["wayfinder-a559", "wayfinder-a563"] as const).map((carrier) => ({
    carrier,
    caseName: carrier,
    document: carrier + ".scenario.json",
    isPack: false,
    authoredAt: "pinned" as const,
  })),
  ...["capped", "clean-pass", "fail-then-repair-pass", "harness-trailer", "negated-contradiction", "oracle-ruling-carried", "oracle-stop", "p2-item-is-not-a-finding", "slug-change-continues", "stall-identity", "task-shape-and-paths", "worker-false-shape", "worker-throws"].map((name) => ({ ...LM, caseName: name })),
];

/** One migrated leg: the catalog document and the case it became. */
export interface MigrationLeg extends LegSpec {
  /** Absolute path of the carrier document. */
  readonly docPath: string;
}

/** The runnable legs C1 migrated plus the two late R14 legs of #76, as the published selections they became. */
export const LEGS: readonly MigrationLeg[] = SPECS.map((spec) => ({ ...spec, docPath: join(CATALOG_ROOT, spec.document) }));

/**
 * The two late R15 legs (pi-workflow-simulator#75, anchor corrected in review round 1).
 *
 * `main` grew them after the feature branch point and #68 deleted the TypeScript tree
 * they lived in, so they had no catalog case at all. Their authoring anchors are **not**
 * the same, which the first version of this table got wrong by labelling both `pinned`:
 *
 * - `declared-zero-blockers-keeps-pass` was ADDED by `a0dd87d`, whose `definition.ts`
 *   still pinned `8baa5bdf…`; `db168ba` is what moved the pin to the shipped `be697301…`.
 *   It is therefore a re-anchored leg (recorded in the carrier `source.note` under #69),
 *   and its authoring bytes are unrecoverable (`.pi/workflows` is untracked) - the same
 *   class as the 13 C1 R15 legs, whose digest this carrier's provenance document holds.
 * - `declared-blockers-still-repair` was ADDED by `db168ba`, which already pinned
 *   `be697301…`, so it is authored-at-pinned and has no separate authoring anchor.
 *
 * The anchor is a frozen digest per leg, read from `main <sha>:…/definition.ts:21`, and
 * the `authoredAt` label is **derived** from it - a hand-written label is what let the
 * first version skip the re-anchor in every guard that reads it. The carrier's
 * `provenance/delivery.json` is per carrier and describes the 13 C1 legs, so
 * `carrierProvenance()` does not describe these; `test/scenario/r14-r15-late-leg-anchors.test.ts`
 * owns them, and the population constants live in `r14-r15-pack-provenance.ts`.
 *
 * 两条 leg 的事实来自 git 历史（一手）：`git log --diff-filter=A -- <leg>.ts` 分别是
 * `a0dd87d` / `db168ba`，对应 commit 的 `definition.ts:21` 分别钉 `8baa5bdf…` / `be697301…`。
 */
export interface LateLegSpec {
  readonly caseName: string;
  /** The digest the commit that ADDED this leg pinned; read from its `definition.ts:21`. */
  readonly authoringSha256: string;
  /** Where that digest was read from; the authoring bytes themselves are gone. */
  readonly authoringEvidence: string;
}

export const LATE_SPECS: readonly LateLegSpec[] = [
  {
    caseName: "declared-blockers-still-repair",
    authoringSha256: "be697301786c61c00f8830aabb62aa7d3838e7c3dc3d344d8ce1297d2e27bd6e",
    authoringEvidence: "main db168ba:scenarios/r15-delivery/definition.ts:21",
  },
  {
    caseName: "declared-zero-blockers-keeps-pass",
    authoringSha256: "8baa5bdf50b71aaf78419f7d0193b8443005c9bda39b1250bb087b3b148fb3db",
    authoringEvidence: "main a0dd87d:scenarios/r15-delivery/definition.ts:21",
  },
];

/** The digest the published carrier pins; the label below is derived against this value. */
export const LM_PINNED_SHA256 = "be697301786c61c00f8830aabb62aa7d3838e7c3dc3d344d8ce1297d2e27bd6e";

/** One late leg: the frozen anchor plus the label derived from it (never hand-written). */
export interface LateLeg extends MigrationLeg, LateLegSpec {}

export const LATE_LEGS: readonly LateLeg[] = LATE_SPECS.map((spec) => ({
  ...LM,
  ...spec,
  authoredAt: spec.authoringSha256 === LM_PINNED_SHA256 ? "pinned" : "ts-module",
  docPath: join(CATALOG_ROOT, LM.document),
}));

/** Every leg this family publishes a case for: the table's legs plus the 2 late R15 ones. */
export const ALL_LEGS: readonly MigrationLeg[] = [...LEGS, ...LATE_LEGS];

/** The 10 carriers, in first-seen order. */
export const CARRIERS: readonly string[] = [...new Set(LEGS.map((leg) => leg.carrier))];

/** The documents this table claims, deduplicated and sorted: the expectation list. */
export function expectedDocuments(): readonly string[] {
  return [...new Set(LEGS.map((leg) => `scenarios/catalog/${FAMILY}/` + leg.document))].sort();
}

/** Every carrier document the family publishes now (`witnesses/`/`teeth/`/`targets/` excluded). */
export function catalogCarrierDocuments(): readonly string[] {
  const found: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (path.endsWith("/witnesses") || path.endsWith("/teeth") || path.endsWith("/targets")) continue;
        visit(path);
      } else if (entry.name.endsWith(".scenario.json") || entry.name.endsWith(".pack.json")) {
        found.push(path.slice(ROOT.length + 1).split("\\").join("/"));
      }
    }
  };
  visit(CATALOG_ROOT);
  return found.sort();
}

/** Two-way document reconciliation; both halves are always reported. */
export function reconcile(expected: readonly string[], actual: readonly string[]): { readonly missing: readonly string[]; readonly orphans: readonly string[] } {
  return {
    missing: actual.filter((path) => !expected.includes(path)),
    orphans: expected.filter((path) => !actual.includes(path)),
  };
}

/** The document a leg's case lives in, as parsed JSON. */
export function carrierDocument(leg: MigrationLeg): Record<string, unknown> {
  return JSON.parse(readFileSync(leg.docPath, "utf8")) as Record<string, unknown>;
}

/** The case object one leg became (a single scenario is its own case). */
export function caseOf(leg: MigrationLeg): Record<string, unknown> {
  const document = carrierDocument(leg);
  if (!leg.isPack) return document;
  const cases = document["cases"] as Record<string, unknown>[];
  const found = cases.find((entry) => entry["name"] === leg.caseName);
  if (found === undefined) throw new Error(leg.caseName + " is not a case of " + leg.docPath);
  return found;
}

/** The teeth control the published case declares (contract #38 section 5). */
export interface TeethControl {
  readonly kind: string;
  readonly scenario: string;
  readonly report: string;
  readonly failedChecks: readonly string[];
}

export function teethControlOf(leg: MigrationLeg): TeethControl {
  const teeth = caseOf(leg)["teeth"] as { controls?: TeethControl[] } | undefined;
  const control = teeth?.controls?.[0];
  if (control === undefined) throw new Error(leg.caseName + " publishes no teeth control");
  return control;
}

/** The shared target block the carrier pins. */
export function carrierTarget(leg: MigrationLeg): { path: string; sha256: string } {
  return carrierDocument(leg)["target"] as { path: string; sha256: string };
}

/**
 * A package-root-relative path resolved against this checkout.
 *
 * Catalog documents spell their target and receipt pointers package-relative
 * (W9/oracle ruling), so a reader must resolve them the way the product does
 * instead of handing the bare string to `readFileSync`.
 */
export function packagePath(pathOrRelative: string): string {
  return isAbsolute(pathOrRelative) ? pathOrRelative : join(ROOT, pathOrRelative);
}

/** Digest of the bytes a target names, read now. */
export function targetDigest(target: { path: string }): string {
  return sha256Bytes(readFileSync(packagePath(target.path)));
}

/**
 * The product's own reference resolver: the catalog plus the promotion candidates.
 * A teeth control that cannot be resolved here fails the gate with
 * teeth-scenario-missing, so the tests must resolve through the same call.
 */
export function productLocator(): ScenarioLocator {
  const input = { packageRoot: ROOT, candidatesRoot: CANDIDATES_ROOT, catalogRoot: join(SCENARIO_ROOT, "catalog") };
  const catalog = scanCatalog(input);
  if (!catalog.ok) throw new Error("catalog scan refused: " + catalog.refusal.code + " " + catalog.refusal.message);
  const candidates = scanCandidates(input);
  if (!candidates.ok) throw new Error("candidate scan refused: " + candidates.refusal.code + " " + candidates.refusal.message);
  return createLocator([...catalog.value, ...candidates.value]);
}

/** Where one leg's witness really lives, as the product would resolve it. */
export function witnessTarget(leg: MigrationLeg): TeethTarget {
  const control = teethControlOf(leg);
  const target = productLocator()(control.scenario);
  if (target === null) throw new Error("no catalog or candidate document publishes the teeth reference " + control.scenario);
  return target;
}

/** A throwaway project root with the three agents the carriers name statically. */
export function makeRunRoot(): { root: string; cwd: string; homeDir: string; dispose(): void } {
  const root = mkdtempSync(join("/mnt/tmp", "pws-c1-migration-"));
  const homeDir = join(root, "home");
  const cwd = join(root, "work", "project");
  const agents = join(cwd, ".pi", "agents");
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(agents, { recursive: true });
  for (const name of ["worker", "reviewer", "oracle"]) {
    writeFileSync(join(agents, name + ".md"), renderAgentFile([["name", name], ["description", name + " role"]]));
  }
  return { root, cwd, homeDir, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** Runs one catalog case, or the witness its published teeth control names. */
export async function runCase(
  leg: MigrationLeg,
  options: { readonly cwd: string; readonly homeDir: string; readonly mutation?: boolean },
): Promise<RunJsonScenarioOutcome> {
  if (options.mutation === true) {
    const target = witnessTarget(leg);
    const selector = target.caseName === null ? {} : { case: target.caseName };
    return runJsonScenarioCase({ path: target.path, ...selector, cwd: options.cwd, homeDir: options.homeDir, env: {} });
  }
  const selector = leg.isPack ? { case: leg.caseName } : {};
  return runJsonScenarioCase({ path: leg.docPath, ...selector, cwd: options.cwd, homeDir: options.homeDir, env: {} });
}

/** Unwraps a run outcome, failing the test with the refusal when the run never started. */
export function ran(outcome: RunJsonScenarioOutcome): RanScenarioCase {
  if (outcome.status !== "ran") throw new Error("the case did not run: " + outcome.status + " " + JSON.stringify(outcome));
  return outcome.result;
}

/** The failed-check set a run recorded, sorted like compareExpectation does. */
export function failedChecksOf(run: { readonly checks: readonly { readonly name: string; readonly status: string }[] }): readonly string[] {
  return run.checks
    .filter((check) => check.status !== "passed")
    .map((check) => check.name)
    .sort();
}
