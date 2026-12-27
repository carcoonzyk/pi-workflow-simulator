/**
 * Fixtures for the A4 report / catalog / CLI lane (pi-workflow-simulator#53).
 *
 * A4 does not own a runner: every report under test is built from a **real** A3
 * run through A1's byte snapshot loader and A2's predicate registry. The fixture
 * therefore reuses A3's compile fixture (its own target script, project agents and
 * home directory under /mnt/tmp) instead of inventing a second, weaker pipeline.
 *
 * The only thing added here is the layer A4 introduces: the identity layout, the
 * catalog index and its directory, and the two production entry points
 * (`simulateJson`, `validateScenario`).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CatalogIndexEntry } from "../../src/catalog/types.ts";
import type { SimulationOutcome } from "../../src/report/index.ts";
import { artifactsRootFor } from "../../src/report/layout.ts";
import { reportLayoutV2 } from "../../src/report/v2/layout.ts";
import type { ReportInputV2 } from "../../src/report/v2/types.ts";
import { simulateJson } from "../../src/cli/json-simulation.ts";
import type { RanScenarioCase } from "../../src/scenario/run-json-case.ts";
import { makeCompileFixture, type CompileFixture } from "../scenario/compile/fixtures.ts";
import { ranOf } from "../scenario/compile/outcomes.ts";

/** A fixed run id, so an assertion can name the run directory instead of globbing. */
export const PINNED_RUN_ID = "20260101T000000000Z-0a0a0a0a";
export const PINNED_NOW = new Date("2026-01-01T00:00:00.000Z");

export const DRAFT_SINGLE = "scenarios/drafts/incident/run-1/single.scenario.json";
export const CATALOG_SINGLE_RELATIVE = "workflow-closeout/catalog-case.scenario.json";
export const CATALOG_INDEX_RELATIVE = "scenarios/catalog/catalog.index.json";

export interface SimulateOptions {
  readonly relativePath?: string;
  readonly catalogId?: string;
  readonly caseName?: string;
  readonly cwd?: string | undefined;
  readonly runId?: string;
}

export interface V2Fixture {
  readonly base: CompileFixture;
  readonly root: string;
  readonly packageRoot: string;
  readonly catalogRoot: string;
  /** Writes a catalog-profile document and returns its index-relative path. */
  writeCatalog(relativeUnderCatalog: string, value: unknown): { readonly relPath: string; readonly absPath: string };
  writeIndex(entries: readonly CatalogIndexEntry[]): string;
  writeIndexRaw(content: string): string;
  simulate(options: SimulateOptions): Promise<SimulationOutcome>;
  /** One real A3 run, so a test can reach its kernel trace and its faults. */
  runReal(relativePath: string, caseName?: string): Promise<RanScenarioCase>;
  /** The exact input `buildReportV2` takes, from an already-finished run. */
  inputFrom(ran: RanScenarioCase): ReportInputV2;
  /** One real A3 run, assembled into the exact input `buildReportV2` takes. */
  reportInput(relativePath: string, options?: { readonly caseName?: string }): Promise<ReportInputV2>;
  dispose(): void;
}

export function makeV2Fixture(): V2Fixture {
  const base = makeCompileFixture();
  const packageRoot = base.root;
  const catalogRoot = join(packageRoot, "scenarios", "catalog");
  mkdirSync(catalogRoot, { recursive: true });

  const writeIndexRaw = (content: string): string => {
    const path = join(packageRoot, CATALOG_INDEX_RELATIVE);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  };

  const writeIndex = (entries: readonly CatalogIndexEntry[]): string =>
    writeIndexRaw(`${JSON.stringify({ indexVersion: 1, contractVersion: 2, scenarios: entries }, null, 2)}\n`);

  const writeCatalog = (relativeUnderCatalog: string, value: unknown): { relPath: string; absPath: string } => {
    // `base.write` serializes the value itself; passing JSON text here would
    // double-encode it into a JSON string.
    const absPath = base.write(`scenarios/catalog/${relativeUnderCatalog}`, value);
    return { relPath: `scenarios/catalog/${relativeUnderCatalog}`, absPath };
  };

  const runReal = async (relativePath: string, caseName?: string): Promise<RanScenarioCase> =>
    ranOf(await base.run(relativePath, caseName === undefined ? {} : { case: caseName }));

  const inputFrom = (ran: RanScenarioCase): ReportInputV2 => ({
    identity: ran.scenario.identity,
    document: ran.scenario.document,
    checkIdentities: ran.scenario.checks,
    preflight: ran.run.preflight,
    target: ran.run.target,
    layout: reportLayoutV2({
      root: artifactsRootFor(base.cwd),
      identity: ran.scenario.identity,
      targetDigest: ran.run.target.sha256,
      runId: PINNED_RUN_ID,
    }),
    calls: ran.run.calls,
    rawCalls: ran.run.rawCalls,
    controls: ran.run.controls,
    checks: ran.run.checks,
    execution: ran.run.execution,
    verdict: ran.run.verdict,
    expectation: ran.run.expectation,
  });

  const simulate = (options: SimulateOptions): Promise<SimulationOutcome> =>
    simulateJson({
      ...(options.relativePath === undefined ? {} : { scenarioPath: base.pathOf(options.relativePath) }),
      ...(options.catalogId === undefined ? {} : { catalogId: options.catalogId }),
      ...(options.caseName === undefined ? {} : { caseName: options.caseName }),
      cwd: options.cwd === undefined ? base.cwd : options.cwd,
      homeDir: base.homeDir,
      env: {},
      packageRoot,
      runId: options.runId ?? PINNED_RUN_ID,
      now: PINNED_NOW,
    });

  return {
    base,
    root: base.root,
    packageRoot,
    catalogRoot,
    writeCatalog,
    writeIndex,
    writeIndexRaw,
    simulate,
    runReal,
    inputFrom,
    async reportInput(relativePath, options = {}) {
      return inputFrom(await runReal(relativePath, options.caseName));
    },
    dispose: () => {
      base.dispose();
    },
  };
}

/** The catalog-profile wrapper A3's `single()` needs to be published evidence. */
export function catalogEvidence(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source: { kind: "incident", issues: ["pi-workflow-simulator#53"] },
    teeth: {
      controls: [
        {
          kind: "defect-reproduction",
          scenario: "workflow-closeout/single-case",
          // An in-memory label, not a published asset: this fixture builds documents,
          // never a catalog tree, and no product code stats `report`. Published
          // pointers are guarded by test/scenario/catalog-legs.test.ts.
          report: "scenarios/catalog/workflow-closeout/teeth/report.json",
          failedChecks: ["verdict-is-pass"],
        },
      ],
    },
    reviewRef: { issue: "pi-workflow-simulator#53", comment: 9542 },
    ...overrides,
  };
}
