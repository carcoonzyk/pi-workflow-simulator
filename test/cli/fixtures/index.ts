/**
 * Delivery fixtures (lane B2, pi-workflow-simulator#20).
 *
 * Every fixture is a self-contained root under `/mnt/tmp` (the project forbids
 * `/tmp`) with its own home directory, so agent discovery can never see the
 * developer's real `~/.pi`. The scenarios themselves are committed files in this
 * directory: the CLI and the Codemode tool have to be proven against the same
 * module shape a user writes, including the relative target path and its pinned
 * digest.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentFile } from "../../agents/fixtures.ts";

const TMP_BASE = "/mnt/tmp";

/** Directory of the committed demo scenarios and targets. */
export const FIXTURES_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * Never copied into `summary.md`, always present in `report.json`:
 * `demo-target.js` puts it in the first worker task.
 */
export const TASK_SENTINEL = "SENTINEL_TASK_TEXT_9f2c1b";

export const DEMO_PASS_SCENARIO = join(FIXTURES_DIR, "demo-scenario.ts");
export const DEMO_VIOLATION_SCENARIO = join(FIXTURES_DIR, "demo-violation-scenario.ts");
/** The same defect, but the scenario expects it: a precise reproduction (exit 0). */
export const DEMO_PRECISE_REPRO_SCENARIO = join(FIXTURES_DIR, "demo-precise-repro-scenario.ts");
export const DEMO_UNSUPPORTED_SCENARIO = join(FIXTURES_DIR, "demo-unsupported-scenario.ts");
export const DEMO_FAULT_SCENARIO = join(FIXTURES_DIR, "demo-fault-scenario.ts");

export interface DeliveryFixture {
  readonly root: string;
  /** Project cwd with a two-agent catalog (`worker`, `reviewer`). */
  readonly cwd: string;
  readonly homeDir: string;
  /** Explicitly empty environment: no developer setting can leak in. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** A regular file where the artifacts root must be a directory. */
  readonly blockedArtifactsRoot: string;
  /** `<cwd>/artifacts`, pre-created as a file to break `mkdir -p` from inside the cwd. */
  blockArtifactsInside(cwd: string): string;
  dispose(): void;
}

export function makeDeliveryFixture(): DeliveryFixture {
  const root = mkdtempSync(join(TMP_BASE, "pws-delivery-"));
  const homeDir = join(root, "home");
  const cwd = join(root, "work", "project");
  const agentsDir = join(cwd, ".pi", "agents");
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(join(agentsDir, "worker.md"), renderAgentFile([["name", "worker"], ["description", "Does the work."]]));
  writeFileSync(join(agentsDir, "reviewer.md"), renderAgentFile([["name", "reviewer"], ["description", "Reviews the work."]]));

  const blockedArtifactsRoot = join(root, "blocked-artifacts");
  writeFileSync(blockedArtifactsRoot, "not a directory\n");

  return {
    root,
    cwd,
    homeDir,
    env: {},
    blockedArtifactsRoot,
    blockArtifactsInside(target: string) {
      // The default root is <cwd>/.pi/artifacts (pi-workflow-simulator#105): blocking the
      // top-level name would no longer block anything, and the "report cannot be written"
      // case would pass by writing successfully.
      mkdirSync(join(target, ".pi"), { recursive: true });
      const artifacts = join(target, ".pi", "artifacts");
      writeFileSync(artifacts, "not a directory\n");
      return artifacts;
    },
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
