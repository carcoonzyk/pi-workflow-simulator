/**
 * Fixtures for the A3 compile/run lane (pi-workflow-simulator#52).
 *
 * Every fixture root is its own directory under /mnt/tmp (the design forbids
 * /tmp) and carries its own target script, project agents and home directory, so
 * a run can never pass because the developer's real ~/.pi or shell cwd happened
 * to be readable. Scenario files are written at real profile paths
 * (`scenarios/drafts/...`, `scenarios/catalog/...`) because the validation
 * profile is derived from the realpath and must never be self-reported.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { renderAgentFile } from "../../agents/fixtures.ts";
import { compileScenarioCase } from "../../../src/scenario/compile/index.ts";
import { buildScenarioPack } from "../../../src/scenario/compile/build.ts";
import type { ScenarioCompileOutcome, ScenarioPackBuildOutcome } from "../../../src/scenario/compile/types.ts";
import type { JsonScenarioCheck } from "../../../src/scenario/json/types.ts";
import { runJsonScenarioCase, type RunJsonScenarioOutcome } from "../../../src/scenario/run-json-case.ts";

const TMP_BASE = "/mnt/tmp";

/** One launch, one observable return value; the target A3 compiles against. */
export const SCRIPT = [
  'const result = await runs.run("a", { agent: "worker", task: "do the thing" });',
  "return { verdict: result.output, waves: 1 };",
].join("\n");

export const DRAFT_SINGLE = "scenarios/drafts/incident/run-1/single.scenario.json";
export const DRAFT_PACK = "scenarios/drafts/incident/run-1/pack.pack.json";
export const CATALOG_PACK = "scenarios/catalog/workflow-closeout/pack.pack.json";

/** A check that reads the target's return value: PASS requires the child output "PASS". */
export function passCheck(name = "verdict-is-pass"): JsonScenarioCheck {
  return { name, predicate: "result.field@1", with: { path: "/verdict", op: "equals", expected: "PASS" } };
}

/** A second, differently shaped check, so a merged case would be visible. */
export function countCheck(name = "launch-once"): JsonScenarioCheck {
  return { name, predicate: "launch.count@1", with: { key: "a", expected: 1 } };
}

/**
 * Catalog pack metadata (contract #43 section 1: `source`/`reviewRef` live inside
 * `meta`, not at the pack root), with the fixture's own family/carrier/title.
 */
export function catalogMeta(): Record<string, unknown> {
  return {
    family: "workflow-closeout",
    carrier: "carrier-pack",
    title: "Two-case pack",
    source: { kind: "incident", issues: ["pi-workflow-simulator#52"] },
    reviewRef: { issue: "pi-workflow-simulator#52", comment: 12 },
  };
}

/** Per-case teeth (contract #43 section 1: catalog packs require them on every case). */
export function caseTeeth(scenario: string): Record<string, unknown> {
  return {
    controls: [
      {
        kind: "mutation",
        scenario,
        // A shipped document may only name an asset inside scenarios/catalog
        // (W9/oracle ruling); the receipt pointer is data, never stat'ed here, and
        // this fixture never writes one. Published pointers are guarded by
        // test/scenario/catalog-legs.test.ts.
        report: "scenarios/catalog/workflow-closeout/teeth/mutation.json",
        failedChecks: ["verdict-is-pass"],
      },
    ],
  };
}

export function sha256Of(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export interface CompileFixture {
  readonly root: string;
  readonly cwd: string;
  readonly homeDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Absolute path of the fixture target; drafts may still name it. */
  readonly targetPath: string;
  /** Package-root-relative spelling of the same target; both profiles accept it. */
  readonly targetRelative: string;
  digest(): string;
  write(relativePath: string, value: unknown): string;
  writeRaw(relativePath: string, content: string): string;
  /** Absolute path of a fixture file, for assertions that must not trust the writer. */
  pathOf(relativePath: string): string;
  single(overrides?: Record<string, unknown>): Record<string, unknown>;
  pack(cases: readonly Record<string, unknown>[], overrides?: Record<string, unknown>): Record<string, unknown>;
  packCase(name: string, overrides?: Record<string, unknown>): Record<string, unknown>;
  compile(relativePath: string, caseName?: string): ScenarioCompileOutcome;
  build(relativePath: string): ScenarioPackBuildOutcome;
  /**
   * Runs one case. `cwd: "fixture"` (default) is the caller-supplied project cwd,
   * `cwd: "none"` omits it entirely so the scenario's own `context.cwd` (or the
   * named refusal) is exercised, and any other string is a literal caller cwd.
   */
  run(
    relativePath: string,
    options?: { readonly case?: string; readonly cwd?: string | undefined },
  ): Promise<RunJsonScenarioOutcome>;
  dispose(): void;
}

export function makeCompileFixture(): CompileFixture {
  const root = realpathSync(mkdtempSync(join(TMP_BASE, "pws-a3-compile-")));
  const cwd = join(root, "work", "project");
  const homeDir = join(root, "home");
  const projectAgentsDir = join(cwd, ".pi", "agents");
  mkdirSync(projectAgentsDir, { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(
    join(projectAgentsDir, "worker.md"),
    renderAgentFile([
      ["name", "worker"],
      ["description", "Does the work."],
    ]),
  );

  // Inside the catalog on purpose: a candidate or catalog document may only
  // reference assets under scenarios/catalog (W9/oracle ruling), and a draft
  // accepts any package-relative path, so one relative spelling serves both
  // profiles and the fixture has a single target identity.
  const targetPath = join(root, "scenarios", "catalog", "targets", "target.js");
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, SCRIPT);
  const targetRelative = "scenarios/catalog/targets/target.js";

  const digest = (): string => sha256Of(targetPath);
  const pathOf = (relativePath: string): string => join(root, relativePath);
  const write = (relativePath: string, value: unknown): string => {
    const path = pathOf(relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    return path;
  };

  return {
    root,
    cwd,
    homeDir,
    env: {},
    targetPath,
    targetRelative,
    digest,
    write,
    writeRaw(relativePath, content) {
      const path = pathOf(relativePath);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
      return path;
    },
    pathOf,
    single(overrides = {}) {
      return {
        contractVersion: 2,
        meta: { family: "workflow-closeout", name: "single-case", title: "Single draft scenario" },
        target: { path: targetRelative, sha256: digest() },
        args: { wave: "W1" },
        results: [{ when: { key: "a" }, return: { ok: true, output: "PASS" } }],
        checks: [passCheck()],
        expect: { verdict: "PASS" },
        ...overrides,
      };
    },
    pack(cases, overrides = {}) {
      return {
        contractVersion: 2,
        meta: { family: "workflow-closeout", carrier: "carrier-pack", title: "Two-case pack" },
        target: { path: targetRelative, sha256: digest() },
        args: { wave: "W1" },
        cases,
        ...overrides,
      };
    },
    packCase(name, overrides = {}) {
      return {
        name,
        title: `${name} case`,
        results: [{ when: { key: "a" }, return: { ok: true, output: "PASS" } }],
        checks: [passCheck()],
        expect: { verdict: "PASS" },
        ...overrides,
      };
    },
    compile(relativePath, caseName) {
      return compileScenarioCase({
        path: pathOf(relativePath),
        ...(caseName === undefined ? {} : { case: caseName }),
      });
    },
    build(relativePath) {
      return buildScenarioPack({ path: pathOf(relativePath) });
    },
    run(relativePath, options = {}) {
      const requested = options.cwd ?? "fixture";
      const effective = requested === "fixture" ? cwd : requested;
      return runJsonScenarioCase({
        path: pathOf(relativePath),
        ...(options.case === undefined ? {} : { case: options.case }),
        ...(effective === "none" ? {} : { cwd: effective }),
        homeDir,
        env: {},
      });
    },
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
