/**
 * The R9-R13 published-carrier table (lane C3 pi-workflow-simulator#67; made
 * TypeScript-free by C5, pi-workflow-simulator#68 item 5).
 *
 * C0 froze the authored input as 27 TypeScript files; C3 migrated their 25 runnable
 * legs into 12 carrier documents. R16/R17 (`pi-workflow-simulator#81`) appended two more
 * single-scenario carriers from `docs/evidence/retired-scenarios/`, so the table carries
 * 27 legs over 14 documents - the count the census pins. **The TypeScript side is now gone** (C5 deleted
 * `scenarios/r9`, `r10-aether536`, `r11-aether549`, `r12-aether548`, `r13-aether553`),
 * so this file no longer loads a module, re-binds a digest or compares two runs. What
 * it keeps is the half that is still checkable against published bytes:
 *
 * - **the expectation list**: which carrier document and case each frozen leg became,
 *   so `reconcile()` can compare it with the documents that really ship - in both
 *   directions, so a carrier nobody claims is as visible as a row naming a document
 *   that is not there;
 * - the dispatch table's JSON-only accessors (`carrierDocument`, `caseOf`,
 *   `jsonChecks`, `carrierTarget`), every one of them parsed from the published
 *   document rather than re-typed here;
 * - `makeRunRoot`/`runJsonLeg`/`ran`, the product-pipeline runs the teeth tests need.
 *
 * ## What retired with the modules, and where it went
 *
 * | retired here | replaced by |
 * | --- | --- |
 * | `tsDefinition` / `runTsLeg` (four-axis TS-vs-JSON differential) | `catalog-corpus-replay.test.ts`: every published case re-runs and must land on its own declared verdict and failure set |
 * | `census` / `tsNameOf` / `mappedFailure` (TS assertion ↔ JSON check) | the replay guard above (verdict + exact failed set per published case); the TS names no longer exist to census. The four-axis R9-R13 differential *result* was declared in pi-workflow-simulator#67 comment 9710 and independently rechecked in that lane's review report - it was never an in-repo data file, and it is not one now |
 * | `reconcileDirectoryRows` / `filesOnDisk` (TS files ↔ table) | `reconcile()` below (catalog documents ↔ this table) |
 *
 * The frontier target anchor is unchanged and still machine-readable:
 * `provenance/<carrier>.json` records authoring == pinned (no re-anchor for R9-R13).
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentFile } from "../agents/fixtures.ts";
import { createLocator, scanCandidates, scanCatalog } from "../../src/lifecycle/locator.ts";
import type { ScenarioLocator, TeethTarget } from "../../src/lifecycle/types.ts";
import { runJsonScenarioCase, type RanScenarioCase, type RunJsonScenarioOutcome } from "../../src/scenario/run-json-case.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SCENARIO_ROOT = join(ROOT, "scenarios");
export const CANDIDATES_ROOT = join(SCENARIO_ROOT, "candidates");
export const CATALOG_ROOT = join(SCENARIO_ROOT, "catalog");
export const FAMILY_R9 = "round-loop-gating";
export const FAMILY_AE = "governed-lane-barrier";
/** The two families this table owns, in corpus order. */
export const FAMILIES: readonly string[] = [FAMILY_R9, FAMILY_AE];

/** One migrated leg: the carrier document and the case it became. */
export interface CarrierRow {
  /** The carrier's identity: `loop`, `governed-lane`, ... */
  readonly carrier: string;
  /** Pack case name; `null` for a single-scenario carrier. */
  readonly caseName: string | null;
  /** Package-relative POSIX path of the catalog document. */
  readonly document: string;
}

const R9 = "scenarios/catalog/round-loop-gating/";
const AE = "scenarios/catalog/governed-lane-barrier/";
const PACK9 = R9 + "loop.pack.json";
const RESUME = R9 + "loop-resume-rounds.scenario.json";
const PACK536 = AE + "governed-lane.pack.json";

const r9Cases = ["clean-pass", "block-not-last", "fail-then-pass", "fake-pass", "harness-trailer", "integration-state-line", "negated-contradiction", "oracle-continue", "oracle-stop", "preflight-blocked-does-not-wedge", "preflight-unparsed-proceeds", "stall", "verdict-frontmatter"];

const single = (carrier: string, document: string): CarrierRow => ({ carrier, caseName: null, document });
const packCase = (carrier: string, caseName: string, document: string): CarrierRow => ({ carrier, caseName, document });

/** The 27 runnable legs: C0's 25 frozen legs, then R16/R17's two clean-pass carriers (#81). */
export const LEG_ROWS: readonly CarrierRow[] = [
  ...r9Cases.map((name): CarrierRow => packCase("loop", name, PACK9)),
  single("loop-resume-rounds", RESUME),
  packCase("governed-lane", "clean-pass", PACK536),
  packCase("governed-lane", "review-fail-then-pass", PACK536),
  single("clean-pass-r1", AE + "clean-pass-r1.scenario.json"),
  single("worker-fails-barrier", AE + "worker-fails-barrier.scenario.json"),
  single("clean-pass-2", AE + "clean-pass-2.scenario.json"),
  single("clean-pass", AE + "clean-pass.scenario.json"),
  single("bounded-rounds-r3", AE + "bounded-rounds-r3.scenario.json"),
  single("clean-pass-3", AE + "clean-pass-3.scenario.json"),
  single("hardening-r1", AE + "hardening-r1.scenario.json"),
  single("resume-guard-r2", AE + "resume-guard-r2.scenario.json"),
  single("worker-fails-barrier-2", AE + "worker-fails-barrier-2.scenario.json"),
  single("clean-pass-4", AE + "clean-pass-4.scenario.json"),
  single("clean-pass-5", AE + "clean-pass-5.scenario.json"),
];

/** The 14 carriers, in first-seen order. */
export const CARRIERS: readonly string[] = [...new Set(LEG_ROWS.map((row) => row.carrier))];

/** The documents this table claims, deduplicated and sorted: the expectation list. */
export function expectedDocuments(): readonly string[] {
  return [...new Set(LEG_ROWS.map((row) => row.document))].sort();
}

/**
 * Every carrier document the families publish now.
 *
 * `witnesses/` and `teeth/` are excluded: they are evidence *about* a carrier, not a
 * carrier. The read walks the real tree, so a document added by hand cannot hide.
 */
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
  for (const family of FAMILIES) visit(join(CATALOG_ROOT, family));
  return found.sort();
}

/** Two-way document reconciliation; both halves are always reported. */
export function reconcile(expected: readonly string[], actual: readonly string[]): { readonly missing: readonly string[]; readonly orphans: readonly string[] } {
  return {
    missing: actual.filter((path) => !expected.includes(path)),
    orphans: expected.filter((path) => !actual.includes(path)),
  };
}

/** The carrier document of one row, as parsed JSON. */
export function carrierDocument(row: CarrierRow): Record<string, unknown> {
  return JSON.parse(readFileSync(join(ROOT, row.document), "utf8")) as Record<string, unknown>;
}

/** The case object one row became (a single scenario is its own case). */
export function caseOf(row: CarrierRow): Record<string, unknown> {
  const document = carrierDocument(row);
  const cases = document["cases"] as Record<string, unknown>[] | undefined;
  if (cases === undefined) return document;
  const found = cases.find((entry) => entry["name"] === row.caseName);
  if (found === undefined) throw new Error(String(row.caseName) + " is not a case of " + row.document);
  return found;
}

/** The JSON checks of one row's case, in authored order. */
export function jsonChecks(row: CarrierRow): readonly { readonly name: string; readonly predicate: string; readonly with?: unknown }[] {
  return caseOf(row)["checks"] as readonly { readonly name: string; readonly predicate: string; readonly with?: unknown }[];
}

/** A package-root-relative path resolved against this checkout. */
export function packagePath(pathOrRelative: string): string {
  return isAbsolute(pathOrRelative) ? pathOrRelative : join(ROOT, pathOrRelative);
}

/** The target block a row's carrier pins. */
export function carrierTarget(row: CarrierRow): { readonly path: string; readonly sha256: string } {
  return carrierDocument(row)["target"] as { readonly path: string; readonly sha256: string };
}

/** The teeth control one row's case publishes (contract #38 section 5). */
export interface TeethControl {
  readonly kind: string;
  readonly scenario: string;
  readonly report: string;
  readonly failedChecks: readonly string[];
}

export function teethControlOf(row: CarrierRow): TeethControl {
  const teeth = caseOf(row)["teeth"] as { controls?: TeethControl[] } | undefined;
  const control = teeth?.controls?.[0];
  if (control === undefined) throw new Error(row.carrier + " publishes no teeth control for " + String(row.caseName));
  return control;
}

/** The product's own reference resolver over the published catalog plus the candidates. */
export function productLocator(): ScenarioLocator {
  const input = { packageRoot: ROOT, candidatesRoot: CANDIDATES_ROOT, catalogRoot: CATALOG_ROOT };
  const catalog = scanCatalog(input);
  if (!catalog.ok) throw new Error("catalog scan refused: " + catalog.refusal.code + " " + catalog.refusal.message);
  const candidates = scanCandidates(input);
  if (!candidates.ok) throw new Error("candidate scan refused: " + candidates.refusal.code + " " + candidates.refusal.message);
  return createLocator([...catalog.value, ...candidates.value]);
}

/** Where one row's witness really lives, as the product would resolve it. */
export function witnessTarget(row: CarrierRow): TeethTarget {
  const target = productLocator()(teethControlOf(row).scenario);
  if (target === null) throw new Error("no catalog document publishes the teeth reference " + teethControlOf(row).scenario);
  return target;
}

/** One throwaway project root with the agents every carrier names. */
export function makeRunRoot(): { root: string; cwd: string; homeDir: string; dispose(): void } {
  const root = mkdtempSync(join("/mnt/tmp", "pws-c3-migration-"));
  const homeDir = join(root, "home");
  const cwd = join(root, "work", "project");
  mkdirSync(join(cwd, ".pi", "agents"), { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  for (const name of ["worker", "reviewer", "oracle", "merger", "delegate", "audit", "scout"]) {
    writeFileSync(join(cwd, ".pi", "agents", name + ".md"), renderAgentFile([["name", name], ["description", name + " role"]]));
  }
  return { root, cwd, homeDir, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** Runs the JSON case the row became, through the product pipeline. */
export async function runJsonLeg(row: CarrierRow, options: { readonly cwd: string; readonly homeDir: string }): Promise<RunJsonScenarioOutcome> {
  const selector = row.caseName === null ? {} : { case: row.caseName };
  return runJsonScenarioCase({ path: join(ROOT, row.document), ...selector, cwd: options.cwd, homeDir: options.homeDir, env: {} });
}

/** Unwraps a run outcome, failing the test with the refusal when the run never started. */
export function ran(outcome: RunJsonScenarioOutcome): RanScenarioCase {
  if (outcome.status !== "ran") throw new Error("the case did not run: " + outcome.status + " " + JSON.stringify(outcome).slice(0, 400));
  return outcome.result;
}

/** `key@occurrence` in launch order. */
export function sequenceOf(run: { readonly calls: readonly { readonly key: string; readonly occurrence: number }[] }): readonly string[] {
  return run.calls.map((call) => call.key + "@" + call.occurrence);
}

/** The failed-check set a run recorded, sorted. */
export function failedChecksOf(run: { readonly checks: readonly { readonly name: string; readonly status: string }[] }): readonly string[] {
  return run.checks.filter((check) => check.status !== "passed").map((check) => check.name).sort();
}

/** The directory a row's carrier lives in, for messages. */
export function carrierDirectory(row: CarrierRow): string {
  return basename(dirname(row.document));
}
