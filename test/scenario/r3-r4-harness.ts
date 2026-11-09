/**
 * Harness for the R3/R4 incident legs (lane B4, pi-workflow-simulator#19).
 *
 * Same shape as `./r1-r2-harness.ts` and for the same reason: the legs must
 * simulate the **frozen** bytes under `scenarios/fixtures/`, so the target stays
 * where it is committed and only the agent catalog (which the preflight really
 * resolves) is fabricated per run. The two targets name different static agents,
 * hence `agents` is a parameter here.
 *
 * Every run gets its own root under /mnt/tmp (the design forbids /tmp) with its own
 * home directory, so a leg can never pass because the developer's real ~/.pi
 * happened to be readable. The scenario module is imported by the test and handed
 * over as a namespace: the runner never resolves a dynamic specifier.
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

/** The child agent names `dist/parallel-chains.js` resolves statically. */
export const PARALLEL_CHAINS_AGENTS: readonly string[] = ["worker", "reviewer", "oracle"];

/** The child agent names `dist/wave-gate.js` resolves statically (prep/baseline use `delegate`). */
export const WAVE_GATE_AGENTS: readonly string[] = ["worker", "reviewer", "delegate"];

/** Absolute path of one scenario module, as `runScenario` wants it. */
export function scenarioPath(scenarioFile: string): string {
  return join(SCENARIO_ROOT, scenarioFile);
}

/** Text of one fixture path, relative to `scenarios/` (e.g. `fixtures/wave-gate/fix/wave-gate.js`). */
export function fixtureText(relativeToScenarios: string): string {
  return readFileSync(join(SCENARIO_ROOT, relativeToScenarios), "utf8");
}

/** sha256 of one fixture path, relative to `scenarios/`, over the bytes on disk. */
export function fixtureDigest(relativeToScenarios: string): string {
  return sha256Bytes(readFileSync(join(SCENARIO_ROOT, relativeToScenarios)));
}

/**
 * Runs one leg over its committed target.
 *
 * `cwd` is a throwaway project root (that is what selects the agent catalog);
 * `scenarioPath` is the real module path, because `target.path` resolves relative
 * to it - the target must be the committed file, not a copy.
 */
export async function runIncident(input: {
  readonly scenarioFile: string;
  readonly module: unknown;
  readonly agents: readonly string[];
}): Promise<ScenarioRunResult> {
  const root = mkdtempSync(join(TMP_BASE, "pws-r3r4-"));
  try {
    const homeDir = join(root, "home");
    const cwd = join(root, "work", "project");
    const agentsDir = join(cwd, ".pi", "agents");
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(agentsDir, { recursive: true });
    for (const name of input.agents) {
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

/** Lines removed/added between two texts, counted as multisets (insertions shift nothing). */
export function lineDelta(before: string, after: string): { readonly removed: number; readonly added: number } {
  const counts = new Map<string, number>();
  for (const line of before.split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);
  for (const line of after.split("\n")) counts.set(line, (counts.get(line) ?? 0) - 1);
  let removed = 0;
  let added = 0;
  for (const delta of counts.values()) {
    if (delta > 0) removed += delta;
    else added -= delta;
  }
  return { removed, added };
}

/** Every check that did not pass, in declaration order (`failed` and `error` alike). */
export function notPassedCheckNames(result: ScenarioRunResult): string[] {
  return result.checks.filter((check) => check.status !== "passed").map((check) => check.name);
}

/** The message of one named check, if the run recorded it. */
export function checkMessage(result: ScenarioRunResult, name: string): string {
  return result.checks.find((check) => check.name === name)?.message ?? "";
}
