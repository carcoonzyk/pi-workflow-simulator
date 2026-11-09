/**
 * End-to-end harness (pi-workflow-simulator#23).
 *
 * It does two things the unit suites deliberately never do:
 *
 * 1. it runs the committed scenario modules from `scenarios/e2e/**` through
 *    `runScenario`, so a leg is the same artifact a user runs;
 * 2. it spawns the real `bin/pi-workflow-simulator.mjs`, so the exit-code contract is
 *    measured on the process boundary instead of on a returned number.
 *
 * The child process is `process.execPath` with a minimal environment: the shell's
 * `PATH`/HOME can decide agent discovery otherwise, and a leg that passed because the
 * developer's real `~/.pi` happened to be readable would prove nothing. `node:child_process`
 * is imported here on purpose and only here - the simulator itself may never dispatch,
 * and `test/guards/no-real-dispatch.test.ts` enforces that over `src/**`, not over the
 * measurement harness.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import { runScenario, type ScenarioRunResult } from "../../src/scenario/index.ts";
import { renderAgentFile } from "../agents/fixtures.ts";

const TMP_BASE = "/mnt/tmp";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** `<repo>/scenarios/e2e`: where every end-to-end leg and target lives. */
export const E2E_SCENARIO_ROOT = join(ROOT, "scenarios", "e2e");
export const SIMULATOR_BIN = join(ROOT, "bin", "pi-workflow-simulator.mjs");

/** Agent names the e2e targets name literally; the preflight's check is static. */
export const E2E_AGENTS: readonly string[] = ["worker", "reviewer", "oracle"];

/** Budget for one CLI process; the suite's own 120 s test timeout is the outer bound. */
const CLI_TIMEOUT_MS = 60_000;

export interface E2eFixture {
  readonly root: string;
  /** Project cwd (agent catalog) handed to the run explicitly, never the shell's. */
  readonly cwd: string;
  readonly homeDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  dispose(): void;
}

export function makeE2eFixture(): E2eFixture {
  const root = mkdtempSync(join(TMP_BASE, "pws-e2e-"));
  const homeDir = join(root, "home");
  const cwd = join(root, "work", "project");
  const agentsDir = join(cwd, ".pi", "agents");
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(agentsDir, { recursive: true });
  for (const name of E2E_AGENTS) {
    writeFileSync(
      join(agentsDir, `${name}.md`),
      renderAgentFile([
        ["name", name],
        ["description", `${name} role, supplied so an e2e leg's static agent names resolve.`],
      ]),
    );
  }
  return {
    root,
    cwd,
    homeDir,
    // Explicitly empty: no PI_*/HOME setting may leak into the catalog.
    env: {},
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Absolute path of one leg module. */
export function legPath(file: string): string {
  return join(E2E_SCENARIO_ROOT, file);
}

/** One in-process run of a committed leg; the runner never resolves a dynamic specifier. */
export async function runLeg(file: string, definition: ScenarioDefinition): Promise<ScenarioRunResult> {
  const fixture = makeE2eFixture();
  try {
    return await runScenario({
      scenarioPath: legPath(file),
      cwd: fixture.cwd,
      homeDir: fixture.homeDir,
      env: fixture.env,
      scenarioModule: { default: definition },
      watchdogMs: 8_000,
    });
  } finally {
    fixture.dispose();
  }
}

export interface CliInvocation {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  /** The exact command line, so evidence can quote what really ran. */
  readonly command: string;
}

/** Runs the real bin for one leg and reports the process boundary facts. */
export async function runBin(
  fixture: E2eFixture,
  file: string,
  extraArgs: readonly string[] = [],
): Promise<CliInvocation> {
  const args = [SIMULATOR_BIN, "run", legPath(file), "--cwd", fixture.cwd, ...extraArgs];
  const started = Date.now();
  const child = spawn(process.execPath, args, {
    cwd: fixture.root,
    // Minimal environment: agent discovery must come from the fixture cwd, not the shell.
    env: { PATH: dirname(process.execPath), HOME: fixture.homeDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stdout = child.stdout;
  const stderr = child.stderr;
  if (stdout === null || stderr === null) throw new Error("the CLI was spawned without pipes; the harness cannot read its output");
  let out = "";
  let err = "";
  stdout.setEncoding("utf8").on("data", (chunk: string) => {
    out += chunk;
  });
  stderr.setEncoding("utf8").on("data", (chunk: string) => {
    err += chunk;
  });
  const killTimer = setTimeout(() => child.kill("SIGKILL"), CLI_TIMEOUT_MS);
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === null) reject(new Error(`the CLI was killed by ${String(signal)}`));
      else resolve(code);
    });
  }).finally(() => {
    clearTimeout(killTimer);
  });
  return { exitCode, stdout: out, stderr: err, durationMs: Date.now() - started, command: [process.execPath, ...args].join(" ") };
}
