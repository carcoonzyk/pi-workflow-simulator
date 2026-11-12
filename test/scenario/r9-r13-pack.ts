/**
 * The R9-R13 carrier table (lane C3, pi-workflow-simulator#67).
 *
 * C0 froze the authored input as 27 TypeScript files (commits `13229c7` for R9 and the
 * shared R10 definition module). 25 of them are runnable legs; the two `definition.ts`
 * modules are *shared* modules with no default export, and every leg of their directory
 * imports them. Both facts live here and nowhere else:
 *
 * - **which** catalog document and case a TS leg became, and which files are shared
 *   definitions rather than legs - so `reconcileDirectoryRows` can require the table to
 *   mirror each carrier directory file for file, in both directions;
 * - the **one** dispatch table both sides share (each carrier's target/args), so the
 *   differential in `r9-r13-pack-differential.test.ts` compares two runs of the same
 *   incident rather than two paraphrases of it;
 * - the **check-name decomposition** rule: a JSON check is either the TS check's own name
 *   or `"<ts check>/<aspect>"`. `census()` refuses both a dropped TS assertion and an
 *   invented JSON one.
 *
 * ## Why the legacy modules are loaded by path
 *
 * The R9-R13 modules were authored before the strict TS gate, and a static import would
 * drag their pre-existing type debt into `npm run typecheck` for every future run. They
 * are required by path and handed to the runner's own shape check (`readScenarioDefinition`),
 * exactly as the R14/R15 carriers do.
 *
 * ## The target anchor
 *
 * R9 and R10-R13 were authored against the bytes they still replay: authoring-time digest
 * == pinned digest (no re-anchor, unlike R14/R15). The digest is recorded machine-readably
 * in each carrier's `provenance/<carrier>.json`, and the TS module's own `target.sha256`
 * is asserted equal to the carrier's, so a silent retarget cannot hide.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentFile } from "../agents/fixtures.ts";
import type { CheckContext, ScenarioDefinition } from "../../src/contracts/scenario.ts";
import { createLocator, scanCandidates, scanCatalog } from "../../src/lifecycle/locator.ts";
import type { ScenarioLocator, TeethTarget } from "../../src/lifecycle/types.ts";
import { readScenarioDefinition } from "../../src/preflight/index.ts";
import { runJsonScenarioCase, type RanScenarioCase, type RunJsonScenarioOutcome } from "../../src/scenario/run-json-case.ts";
import { runScenario, type ScenarioRunResult } from "../../src/scenario/index.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SCENARIO_ROOT = join(ROOT, "scenarios");
export const CANDIDATES_ROOT = join(SCENARIO_ROOT, "candidates");
export const FAMILY_R9 = "round-loop-gating";
export const FAMILY_AE = "governed-lane-barrier";

export type RowKind = "leg" | "shared-definition";

export interface MigrationRow {
  readonly directory: string;
  readonly file: string;
  readonly kind: RowKind;
  /** The carrier document's identity: `loop`, `governed-lane`, ... */
  readonly carrier: string;
  /** Pack case name; `null` for a single-scenario carrier and for a shared definition. */
  readonly caseName: string | null;
  /** Package-relative POSIX path of the catalog document (or of the pack a definition belongs to). */
  readonly document: string;
}

const R9 = "scenarios/catalog/round-loop-gating/";
const AE = "scenarios/catalog/governed-lane-barrier/";
const PACK9 = R9 + "loop.pack.json";
const RESUME = R9 + "loop-resume-rounds.scenario.json";
const PACK536 = AE + "governed-lane.pack.json";

const r9Cases = ["clean-pass", "block-not-last", "fail-then-pass", "fake-pass", "harness-trailer", "integration-state-line", "negated-contradiction", "oracle-continue", "oracle-stop", "preflight-blocked-does-not-wedge", "preflight-unparsed-proceeds", "stall", "verdict-frontmatter"];

const single = (directory: string, file: string, carrier: string, document: string): MigrationRow => ({ directory, file, kind: "leg", carrier, caseName: null, document });
const definition = (directory: string, carrier: string, document: string): MigrationRow => ({ directory, file: "definition.ts", kind: "shared-definition", carrier, caseName: null, document });

/** One row per committed TypeScript file: 25 legs + 2 shared definitions = the 27 C0 froze. */
export const ROWS: readonly MigrationRow[] = [
  ...r9Cases.map((name): MigrationRow => ({ directory: "r9", file: name + ".ts", kind: "leg", carrier: "loop", caseName: name, document: PACK9 })),
  definition("r9", "loop", PACK9),
  single("r9", "resume-rounds.ts", "loop-resume-rounds", RESUME),
  { directory: "r10-aether536", file: "clean-pass.ts", kind: "leg", carrier: "governed-lane", caseName: "clean-pass", document: PACK536 },
  { directory: "r10-aether536", file: "review-fail-then-pass.ts", kind: "leg", carrier: "governed-lane", caseName: "review-fail-then-pass", document: PACK536 },
  definition("r10-aether536", "governed-lane", PACK536),
  single("r10-aether536", "clean-pass-r1.ts", "clean-pass-r1", AE + "clean-pass-r1.scenario.json"),
  single("r10-aether536", "worker-fails-barrier.ts", "worker-fails-barrier", AE + "worker-fails-barrier.scenario.json"),
  single("r11-aether549", "549-clean-pass.ts", "clean-pass-2", AE + "clean-pass-2.scenario.json"),
  single("r12-aether548", "548-clean-pass.ts", "clean-pass", AE + "clean-pass.scenario.json"),
  single("r12-aether548", "bounded-rounds-r3.ts", "bounded-rounds-r3", AE + "bounded-rounds-r3.scenario.json"),
  single("r13-aether553", "553-clean-pass.ts", "clean-pass-3", AE + "clean-pass-3.scenario.json"),
  single("r13-aether553", "553-hardening-r1.ts", "hardening-r1", AE + "hardening-r1.scenario.json"),
  single("r13-aether553", "553-resume-guard-r2.ts", "resume-guard-r2", AE + "resume-guard-r2.scenario.json"),
  single("r13-aether553", "553-worker-fails-barrier.ts", "worker-fails-barrier-2", AE + "worker-fails-barrier-2.scenario.json"),
];

/** The runnable legs: the rows the differential and the assertion census both walk. */
export const LEG_ROWS: readonly MigrationRow[] = ROWS.filter((row) => row.kind === "leg");
/** The shared modules: committed files, never simulated, but reconciled like any other. */
export const DEFINITION_ROWS: readonly MigrationRow[] = ROWS.filter((row) => row.kind === "shared-definition");
/** Carrier directories this table owns. */
export const DIRECTORIES: readonly string[] = [...new Set(ROWS.map((row) => row.directory))];

/** The carrier document of one row, as parsed JSON. */
export function carrierDocument(row: MigrationRow): Record<string, unknown> {
  return JSON.parse(readFileSync(join(ROOT, row.document), "utf8")) as Record<string, unknown>;
}

/** The case object one row became (a single scenario is its own case). */
export function caseOf(row: MigrationRow): Record<string, unknown> {
  const document = carrierDocument(row);
  const cases = document["cases"] as Record<string, unknown>[] | undefined;
  if (cases === undefined) return document;
  const found = cases.find((entry) => entry["name"] === row.caseName);
  if (found === undefined) throw new Error(String(row.caseName) + " is not a case of " + row.document);
  return found;
}

/** The JSON checks of one row's case, in authored order. */
export function jsonChecks(row: MigrationRow): readonly { readonly name: string; readonly predicate: string; readonly with?: unknown }[] {
  return caseOf(row)["checks"] as readonly { readonly name: string; readonly predicate: string; readonly with?: unknown }[];
}

/** The compiled legacy definition of one leg, through the runner's own shape check. */
export function tsDefinition(row: MigrationRow): ScenarioDefinition {
  const file = join(SCENARIO_ROOT, row.directory, row.file);
  return readScenarioDefinition(createRequire(import.meta.url)(file) as unknown);
}

/** A package-root-relative path resolved against this checkout. */
export function packagePath(pathOrRelative: string): string {
  return isAbsolute(pathOrRelative) ? pathOrRelative : join(ROOT, pathOrRelative);
}

/** The target block a row's carrier pins. */
export function carrierTarget(row: MigrationRow): { readonly path: string; readonly sha256: string } {
  return carrierDocument(row)["target"] as { readonly path: string; readonly sha256: string };
}

/** The teeth control one row's case publishes (contract #38 section 5). */
export interface TeethControl {
  readonly kind: string;
  readonly scenario: string;
  readonly report: string;
  readonly failedChecks: readonly string[];
}

export function teethControlOf(row: MigrationRow): TeethControl {
  const teeth = caseOf(row)["teeth"] as { controls?: TeethControl[] } | undefined;
  const control = teeth?.controls?.[0];
  if (control === undefined) throw new Error(row.carrier + " publishes no teeth control for " + String(row.caseName));
  return control;
}

/** The product's own reference resolver over the published catalog plus the candidates. */
export function productLocator(): ScenarioLocator {
  const input = { packageRoot: ROOT, candidatesRoot: CANDIDATES_ROOT, catalogRoot: join(SCENARIO_ROOT, "catalog") };
  const catalog = scanCatalog(input);
  if (!catalog.ok) throw new Error("catalog scan refused: " + catalog.refusal.code + " " + catalog.refusal.message);
  const candidates = scanCandidates(input);
  if (!candidates.ok) throw new Error("candidate scan refused: " + candidates.refusal.code + " " + candidates.refusal.message);
  return createLocator([...catalog.value, ...candidates.value]);
}

/** Where one row's witness really lives, as the product would resolve it. */
export function witnessTarget(row: MigrationRow): TeethTarget {
  const target = productLocator()(teethControlOf(row).scenario);
  if (target === null) throw new Error("no catalog document publishes the teeth reference " + teethControlOf(row).scenario);
  return target;
}

/**
 * The check a JSON name belongs to: an exact match wins, then the `"<name>/<aspect>"`
 * extension; anything else belongs to no TS check and is an invention.
 */
export function tsNameOf(jsonName: string, tsNames: readonly string[]): string | null {
  if (tsNames.includes(jsonName)) return jsonName;
  return tsNames.find((name) => jsonName.startsWith(name + "/")) ?? null;
}

export interface Census {
  /** TS checks the JSON case does not represent at all. */
  readonly missing: readonly string[];
  /** JSON checks naming no TS check. */
  readonly orphans: readonly string[];
}

export function census(tsNames: readonly string[], jsonNames: readonly string[]): Census {
  return {
    missing: tsNames.filter((name) => !jsonNames.some((json) => tsNameOf(json, tsNames) === name)),
    orphans: jsonNames.filter((name) => tsNameOf(name, tsNames) === null),
  };
}

/** What the JSON case must report as failed when the TS leg failed `failed`. */
export function mappedFailure(jsonNames: readonly string[], tsNames: readonly string[], failed: readonly string[]): readonly string[] {
  const wanted = new Set(failed);
  return jsonNames.filter((name) => {
    const owner = tsNameOf(name, tsNames);
    return owner !== null && wanted.has(owner);
  });
}

/**
 * Directory reconciliation: the committed `.ts` files and the table rows must be the
 * same set, in both directions. A file nobody migrated is as much a defect as a row
 * naming a file that no longer exists, so both are reported (never only one).
 */
export function reconcileDirectoryRows(
  directory: string,
  tableFiles: readonly string[],
  diskFiles: readonly string[],
): Census {
  return {
    missing: diskFiles.filter((name) => !tableFiles.includes(name)).map((name) => join(directory, name)),
    orphans: tableFiles.filter((name) => !diskFiles.includes(name)).map((name) => join(directory, name)),
  };
}

/** The `.ts` files a carrier directory really holds, as `reconcileDirectoryRows` wants them. */
export function filesOnDisk(directory: string): readonly string[] {
  return readdirSync(join(SCENARIO_ROOT, directory)).filter((name) => name.endsWith(".ts")).sort();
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

/** Runs the legacy leg, re-bound to the target the carrier pins (the published asset). */
export async function runTsLeg(row: MigrationRow, options: { readonly cwd: string; readonly homeDir: string }): Promise<ScenarioRunResult> {
  const binding = carrierTarget(row);
  return runScenario({
    scenarioPath: join(SCENARIO_ROOT, row.directory, row.file),
    cwd: options.cwd,
    homeDir: options.homeDir,
    env: {},
    scenarioModule: { default: { ...tsDefinition(row), target: { path: packagePath(binding.path), sha256: binding.sha256 } } },
  });
}

/** Runs the JSON case the row became. */
export async function runJsonLeg(row: MigrationRow, options: { readonly cwd: string; readonly homeDir: string }): Promise<RunJsonScenarioOutcome> {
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

/** The launch params of one run, keyed by `key@occurrence`, for the params axis. */
export function paramsOf(run: { readonly calls: readonly { readonly key: string; readonly occurrence: number; readonly params: Readonly<Record<string, unknown>> }[] }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const call of run.calls) out[call.key + "@" + call.occurrence] = call.params;
  return out;
}

/** The directory a row's carrier lives in, for messages. */
export function carrierDirectory(row: MigrationRow): string {
  return basename(dirname(row.document));
}

export type { CheckContext };
