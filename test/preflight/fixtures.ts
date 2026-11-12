/**
 * Preflight fixtures (lane A3, pi-workflow-simulator#14).
 *
 * Every fixture is a self-contained root under /mnt/tmp (the design forbids
 * /tmp), with its own home directory, so discovery never sees the developer's
 * real ~/.pi, ~/.agents or an unrelated project root. A test that accidentally
 * depended on the machine would fail here instead of passing for the wrong
 * reason.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import { renderAgentFile, type FrontmatterField } from "../agents/fixtures.ts";

const TMP_BASE = "/mnt/tmp";

/** One worker launch; a static key the spawn-budget probe can prove. */
export const DEFAULT_SCRIPT = [
  'const result = await runs.run("a", { agent: "worker", task: "do the thing" });',
  "return result.output;",
].join("\n");

export const DEFAULT_AGENT: readonly FrontmatterField[] = [
  ["name", "worker"],
  ["description", "Does the work."],
];

export interface PreflightFixtureOptions {
  /** Target script body; defaults to DEFAULT_SCRIPT. */
  readonly script?: string;
  /** Project agent definitions; defaults to a single `worker`. */
  readonly agents?: readonly (readonly FrontmatterField[])[];
  /** Extra files (repository-relative to the fixture root) written verbatim. */
  readonly files?: Readonly<Record<string, string>>;
}

export interface PreflightFixture {
  readonly root: string;
  readonly cwd: string;
  readonly homeDir: string;
  /** Explicit environment: never `process.env`, so no real setting leaks in. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly scenarioPath: string;
  readonly targetPath: string;
  /** `target.path` as a scenario writes it: relative to the scenario file. */
  readonly targetRelative: string;
  readonly projectAgentsDir: string;
  /** Current digest of the target file bytes. */
  digest(): string;
  /**
   * A scenario definition with the fixture's target/args; override any field.
   *
   * The override seam survives the hard cutover (pi-workflow-simulator#68) because
   * negative controls still need to hand a *broken* value to the preflight. What
   * changed is who answers for the shape: the type, plus the A1 JSON schema for the
   * only runtime input - the retired `defineScenario` checker went with the module
   * loader it existed for.
   */
  definition(overrides?: Record<string, unknown>): ScenarioDefinition;
  writeTarget(content: string): string;
  dispose(): void;
}

export function makePreflightFixture(options: PreflightFixtureOptions = {}): PreflightFixture {
  const root = mkdtempSync(join(TMP_BASE, "pws-preflight-"));
  const homeDir = join(root, "home");
  const cwd = join(root, "work", "project");
  const projectAgentsDir = join(cwd, ".pi", "agents");
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(projectAgentsDir, { recursive: true });

  for (const fields of options.agents ?? [DEFAULT_AGENT]) {
    const fileName = `${fields.find(([key]) => key === "name")?.[1] ?? "agent"}.md`;
    writeFileSync(join(projectAgentsDir, fileName), renderAgentFile(fields));
  }

  const scenarioPath = join(cwd, "scenarios", "captured.ts");
  mkdirSync(dirname(scenarioPath), { recursive: true });
  writeFileSync(scenarioPath, "// placed for identity only; A3 never imports it.\n");

  const targetPath = join(cwd, "fixtures", "target.js");
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, options.script ?? DEFAULT_SCRIPT);

  for (const [path, content] of Object.entries(options.files ?? {})) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }

  const digest = (): string => sha256Bytes(readFileSync(targetPath));

  return {
    root,
    cwd,
    homeDir,
    env: {},
    scenarioPath,
    targetPath,
    targetRelative: "../fixtures/target.js",
    projectAgentsDir,
    digest,
    definition(overrides = {}) {
      const value = {
        target: { path: "../fixtures/target.js", sha256: digest() },
        args: {},
        results: [],
        checks: {},
        expect: { verdict: "PASS" },
        ...overrides,
      };
      // SAFETY: the literal above is a well-formed ScenarioDefinition; `overrides`
      // exists so a negative control can break exactly one field, and those controls
      // are type-checked here / schema-checked in test/scenario/json/schema.test.ts.
      return value as unknown as ScenarioDefinition;
    },
    writeTarget(content) {
      writeFileSync(targetPath, content);
      return targetPath;
    },
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
