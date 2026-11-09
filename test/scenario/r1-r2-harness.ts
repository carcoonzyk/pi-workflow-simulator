/**
 * Harness for the R1/R2 incident legs (lane B3, pi-workflow-simulator#18).
 *
 * The difference from `./fixtures.ts` is deliberate: those fixtures *write* a
 * throwaway target, while these legs must simulate the **frozen** bytes under
 * `scenarios/fixtures/`. So the target stays where it is committed, and only the
 * agent catalog (which the preflight really resolves) is fabricated per run.
 *
 * Every run gets its own root under /mnt/tmp (the design forbids /tmp) with its
 * own home directory, so a leg can never pass because the developer's real
 * ~/.pi happened to be readable. The scenario module is imported by the test and
 * handed over as a namespace: the runner never resolves a dynamic specifier
 * (design #7, `test/guards/dispatch-scanner.ts`).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runScenario, type ScenarioRunResult } from "../../src/scenario/index.ts";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import { renderAgentFile } from "../agents/fixtures.ts";

const TMP_BASE = "/mnt/tmp";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** `<repo>/scenarios`: where every leg and every frozen fixture lives. */
export const SCENARIO_ROOT = join(ROOT, "scenarios");

/** `<repo>/scenarios/fixtures/parallel-chains`. */
export const FIXTURE_ROOT = join(SCENARIO_ROOT, "fixtures", "parallel-chains");

/**
 * The child agent names the frozen target names *statically* (the preflight's
 * agent check is static, so the catalog must contain every literal the script
 * can resolve, not only the ones this scenario launches).
 */
export const FROZEN_TARGET_AGENTS: readonly string[] = ["worker", "reviewer", "oracle"];

/** Absolute path of one scenario module, as `runScenario` wants it. */
export function scenarioPath(scenarioFile: string): string {
  return join(SCENARIO_ROOT, scenarioFile);
}

/** Text of one frozen fixture file. */
export function fixtureText(fixtureFile: string): string {
  return readFileSync(join(FIXTURE_ROOT, fixtureFile), "utf8");
}

/** sha256 of one frozen fixture file, over the bytes on disk. */
export function fixtureDigest(fixtureFile: string): string {
  return sha256Bytes(readFileSync(join(FIXTURE_ROOT, fixtureFile)));
}

/**
 * Runs one leg over its committed target.
 *
 * `cwd` is a throwaway project root (that is what selects the agent catalog);
 * `scenarioPath` is the real module path, because `target.path` resolves
 * relative to it - the target must be the committed file, not a copy.
 */
export async function runIncident(input: {
  readonly scenarioFile: string;
  readonly module: unknown;
}): Promise<ScenarioRunResult> {
  const root = mkdtempSync(join(TMP_BASE, "pws-r1r2-"));
  try {
    const homeDir = join(root, "home");
    const cwd = join(root, "work", "project");
    const agentsDir = join(cwd, ".pi", "agents");
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(agentsDir, { recursive: true });
    for (const name of FROZEN_TARGET_AGENTS) {
      writeFileSync(
        join(agentsDir, `${name}.md`),
        renderAgentFile([
          ["name", name],
          ["description", `${name} role, supplied so the frozen target's static agent names resolve.`],
        ]),
      );
    }
    return await runScenario({
      scenarioPath: scenarioPath(input.scenarioFile),
      cwd,
      homeDir,
      // Explicit empty env: no PI_*/HOME setting may leak into the catalog.
      env: {},
      scenarioModule: input.module,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Every check that did not pass, in declaration order (`failed` and `error` alike). */
export function notPassedCheckNames(result: ScenarioRunResult): string[] {
  return result.checks.filter((check) => check.status !== "passed").map((check) => check.name);
}

/** The message of one named check, if the run recorded it. */
export function checkMessage(result: ScenarioRunResult, name: string): string {
  return result.checks.find((check) => check.name === name)?.message ?? "";
}
