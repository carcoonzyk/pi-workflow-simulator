/**
 * The R14/R15 carrier table (lane C1, pi-workflow-simulator#64).
 *
 * Every migrated leg keeps its TS module next to the JSON case it became, so the
 * differential in r14-r15-pack-migration.test.ts runs both sides of the same
 * incident. Four facts live here and nowhere else:
 *
 * - **which** catalog document and case a TS leg became;
 * - the **one** dispatch table both sides share (the pack's args/target);
 * - the **check-name decomposition** rule: a JSON check is either the TS check's
 *   own name or "<ts check>/<aspect>". A single TS assertion that needs three
 *   predicates (status + rounds + oracle) is spelled that way, and census()
 *   refuses either a dropped TS check or an invented JSON one;
 * - **where the witnesses live**: a teeth control is resolved through the product's
 *   own locator (scenarios/catalog + scenarios/candidates), never through a path
 *   this file invents. runCase(..., {mutation: true}) therefore simulates exactly
 *   the document the published control names.
 *
 * ## Why the legacy modules are loaded by path
 *
 * The R14/R15 modules are the *migrated* artifacts, not the destination: they were
 * authored before the strict TS gate, and a static import would drag their
 * pre-existing type debt into "npm run typecheck" for every future run. They are
 * therefore required by absolute path and handed to the runner, which validates
 * the shape itself (readScenarioDefinition) exactly as it does for a real caller.
 * The bytes are the committed bytes either way.
 *
 * ## The target anchor
 *
 * Two carriers were authored against a script digest that later moved on, so 25 of
 * the legs replay against a target whose bytes differ from the ones they were
 * written against (12 carried R14 legs at 6dd0d016..., pinned at 7cde1786...; 13
 * R15 legs at 6d1af38f..., pinned at be697301...). Contract #44 section Q5 forbids
 * an automatic re-anchor, so the old modules stay byte-identical. Where each leg's
 * authoring digest is recorded lives in `r14-r15-pack-provenance.ts`: as a machine-
 * readable field of the carrier's own provenance metadata, never as prose the guard
 * has to scrape. Five further R14 legs (a5xx) were authored against the pinned
 * bytes, so they are not re-anchored at all.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentFile } from "../agents/fixtures.ts";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import { createLocator, scanCandidates, scanCatalog } from "../../src/lifecycle/locator.ts";
import type { ScenarioLocator, TeethTarget } from "../../src/lifecycle/types.ts";
import { readScenarioDefinition } from "../../src/preflight/index.ts";
import { runJsonScenarioCase, type RanScenarioCase, type RunJsonScenarioOutcome } from "../../src/scenario/run-json-case.ts";
import { runScenario, type ScenarioRunResult } from "../../src/scenario/index.ts";
import { sha256Bytes } from "../../src/vendor/manifest.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SCENARIO_ROOT = join(ROOT, "scenarios");
export const CATALOG_ROOT = join(SCENARIO_ROOT, "catalog/workflow-verdict-routing");
export const CANDIDATES_ROOT = join(SCENARIO_ROOT, "candidates");
/** Carrier directories whose committed .ts files must match the table exactly. */
export const LEG_DIRECTORIES: readonly string[] = [join(SCENARIO_ROOT, "r14-wayfinder-loop"), join(SCENARIO_ROOT, "r15-delivery")];

export type CarrierName =
  | "wayfinder-a552"
  | "wayfinder-a554"
  | "wayfinder-a554-r3-converge"
  | "wayfinder-a554-verify"
  | "wayfinder-a555"
  | "wayfinder-a561"
  | "wayfinder-a562"
  | "delivery";

/**
 * Where a leg's authoring-time digest is recorded. It is an expectation of this
 * table, not a copy of the metadata: the guards compare the carrier's provenance
 * document against it, so a metadata edit cannot move both sides at once.
 *
 * - `frozen-fixture`: the authoring bytes are recoverable and frozen under test/;
 * - `ts-module`: the legacy module still records the digest, the bytes are gone;
 * - `pinned`: the leg was authored against the bytes the carrier pins.
 */
export type AuthoringRecord = "frozen-fixture" | "ts-module" | "pinned";

interface LegSpec {
  readonly carrier: CarrierName;
  readonly caseName: string;
  readonly directory: string;
  readonly file: string;
  readonly document: string;
  readonly isPack: boolean;
  readonly authoredAt: AuthoringRecord;
}

const A552 = { carrier: "wayfinder-a552", directory: "r14-wayfinder-loop", document: "wayfinder-a552.pack.json", isPack: true, authoredAt: "frozen-fixture" } as const;
const LM = { carrier: "delivery", directory: "r15-delivery", document: "delivery.pack.json", isPack: true, authoredAt: "ts-module" } as const;

const SPECS: readonly LegSpec[] = [
  ...["clean-pass", "fail-then-repair-pass", "harness-trailer", "negated-contradiction", "oracle-ruling-carried", "oracle-stop", "slug-change-continues", "stall-identity", "task-shape-and-paths", "worker-false-shape", "worker-throws"].map((name) => ({ ...A552, caseName: name, file: name + ".ts" })),
  {
    carrier: "wayfinder-a554",
    caseName: "wayfinder-a554",
    directory: "r14-wayfinder-loop",
    file: "a554-clean-pass.ts",
    document: "wayfinder-a554.scenario.json",
    isPack: false,
    authoredAt: "frozen-fixture",
  },
  // The five legs frozen by pi-workflow-simulator#71 (ruling comment 9694). Their
  // args differ from every other R14 leg, so contract #43 section 1 gives each its
  // own carrier document: one leg, one shared target/args/context binding.
  ...([
    { carrier: "wayfinder-a554-r3-converge", file: "a554-r3-converge.ts" },
    { carrier: "wayfinder-a554-verify", file: "a554-verify.ts" },
    { carrier: "wayfinder-a555", file: "a555-clean-pass.ts" },
    { carrier: "wayfinder-a561", file: "a561-clean-pass.ts" },
    { carrier: "wayfinder-a562", file: "a562-clean-pass.ts" },
  ] as const).map((entry) => ({
    carrier: entry.carrier,
    caseName: entry.carrier,
    directory: "r14-wayfinder-loop",
    file: entry.file,
    document: entry.carrier + ".scenario.json",
    isPack: false,
    authoredAt: "pinned" as const,
  })),
  ...["capped", "clean-pass", "fail-then-repair-pass", "harness-trailer", "negated-contradiction", "oracle-ruling-carried", "oracle-stop", "p2-item-is-not-a-finding", "slug-change-continues", "stall-identity", "task-shape-and-paths", "worker-false-shape", "worker-throws"].map((name) => ({ ...LM, caseName: name, file: name + ".ts" })),
];

/** One migrated leg: the legacy module, the catalog document, and the case it became. */
export interface MigrationLeg extends LegSpec {
  readonly docPath: string;
  readonly scenarioFile: string;
  readonly definition: ScenarioDefinition;
}

const legacyRequire = createRequire(import.meta.url);

/** Loads one committed legacy leg and hands it to the runner's own shape check. */
function loadLeg(file: string): ScenarioDefinition {
  return readScenarioDefinition(legacyRequire(file) as unknown);
}

export const LEGS: readonly MigrationLeg[] = SPECS.map((spec) => {
  const scenarioFile = join(SCENARIO_ROOT, spec.directory, spec.file);
  return { ...spec, docPath: join(CATALOG_ROOT, spec.document), scenarioFile, definition: loadLeg(scenarioFile) };
});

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

/** The shared target block the carrier pins; the TS leg is re-anchored to it. */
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

/**
 * The check a JSON name belongs to: an exact match wins, then the "<name>/<aspect>"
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

/** What the JSON case must report as failed when the TS leg failed "failed". */
export function mappedFailure(jsonNames: readonly string[], tsNames: readonly string[], failed: readonly string[]): readonly string[] {
  const wanted = new Set(failed);
  return jsonNames
    .filter((name) => {
      const owner = tsNameOf(name, tsNames);
      return owner !== null && wanted.has(owner);
    })
    .sort();
}

/**
 * Directory reconciliation: the committed legs and the migration table must be the
 * same set. "definition.ts" is the shared definition, not a leg, so it is the one
 * excluded name - every other .ts file in a carrier directory must have a row.
 */
export function reconcileDirectory(directory: string, files: readonly string[]): Census {
  const onDisk = readdirSync(directory).filter((name) => name.endsWith(".ts") && name !== "definition.ts");
  return {
    missing: onDisk.filter((name) => !files.includes(name)).map((name) => join(basename(directory), name)),
    orphans: files.filter((name) => !onDisk.includes(name)).map((name) => join(basename(directory), name)),
  };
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

/**
 * Runs the TS leg against a target binding, defaulting to the one the carrier pins.
 *
 * The legacy module's own target path is doc-dir relative and predates the
 * published-asset rule, so the differential always re-binds it to a target this
 * table resolved: the pinned catalog asset for the current-bytes replay, or the
 * frozen authoring bytes for the #69 historical differential.
 */
export async function runTsLeg(
  leg: MigrationLeg,
  options: {
    readonly definition?: ScenarioDefinition;
    readonly cwd: string;
    readonly homeDir: string;
    readonly target?: { readonly path: string; readonly sha256: string };
  },
): Promise<ScenarioRunResult> {
  const binding = options.target ?? carrierTarget(leg);
  return runScenario({
    scenarioPath: leg.scenarioFile,
    cwd: options.cwd,
    homeDir: options.homeDir,
    env: {},
    scenarioModule: { default: { ...(options.definition ?? leg.definition), target: { ...binding, path: packagePath(binding.path) } } },
  });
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
