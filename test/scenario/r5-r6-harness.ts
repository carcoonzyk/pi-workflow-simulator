/**
 * Harness for the R5/R6 legs (lane B5, pi-workflow-simulator#22).
 *
 * The scenario modules are the committed files, and their `target` paths resolve
 * relative to them, so the targets are the committed bytes under
 * `scenarios/r5/targets` / `scenarios/r6/targets` - never a rewritten copy. Only
 * the agent catalog (which the preflight really resolves) is fabricated per run:
 *
 * - every run gets its own root under /mnt/tmp (the design forbids /tmp) with its
 *   own home directory, so a leg cannot pass because the developer's real ~/.pi
 *   happened to be readable;
 * - the environment is an explicit empty object, so no PI_ or HOME setting leaks in;
 * - the scenario namespace is handed over by the test: the runner never resolves a
 *   dynamic specifier (`test/guards/dispatch-scanner.ts`).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runScenario, type ScenarioRunResult } from "../../src/scenario/index.ts";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import { renderAgentFile } from "../agents/fixtures.ts";

const TMP_BASE = "/mnt/tmp";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** `<repo>/scenarios`: where every leg and every target lives. */
export const SCENARIO_ROOT = join(ROOT, "scenarios");

/**
 * Child agent names the R5/R6 targets name literally. The preflight's agent check
 * is static, so the catalog must resolve every literal the script can reach.
 */
export const TARGET_AGENTS: readonly string[] = ["worker", "reviewer", "oracle"];

/** Absolute path of one scenario module, as `runScenario` wants it. */
export function scenarioPath(scenarioFile: string): string {
  return join(SCENARIO_ROOT, scenarioFile);
}

/** Text of one committed target file (path relative to `scenarios/`). */
export function targetText(targetFile: string): string {
  return readFileSync(join(SCENARIO_ROOT, targetFile), "utf8");
}

/** sha256 over the bytes on disk: the digest a leg's `target.sha256` must declare. */
export function targetDigest(targetFile: string): string {
  return sha256Bytes(readFileSync(join(SCENARIO_ROOT, targetFile)));
}

/** Runs one leg over its committed target. */
export async function runLeg(input: {
  readonly scenarioFile: string;
  readonly module: unknown;
  readonly watchdogMs?: number;
}): Promise<ScenarioRunResult> {
  const root = mkdtempSync(join(TMP_BASE, "pws-r5r6-"));
  try {
    const homeDir = join(root, "home");
    const cwd = join(root, "work", "project");
    const agentsDir = join(cwd, ".pi", "agents");
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(agentsDir, { recursive: true });
    for (const name of TARGET_AGENTS) {
      writeFileSync(
        join(agentsDir, `${name}.md`),
        renderAgentFile([
          ["name", name],
          ["description", `${name} role, supplied so the leg's static agent names resolve.`],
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
      ...(input.watchdogMs === undefined ? {} : { watchdogMs: input.watchdogMs }),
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
