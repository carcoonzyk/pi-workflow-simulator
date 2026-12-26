/**
 * Report artifact layout (lane B2, pi-workflow-simulator#20 item 1; design #7
 * section 3).
 *
 * ```text
 * .pi/artifacts/runs/<scenario-id>/<target-digest>/<run-id>/{report.json,trace.jsonl,summary.md}
 * ```
 *
 * Three parts, each with one reason to exist:
 *
 * - **scenario id**: the scenario file's stem, so a human can find the run of the
 *   scenario they are debugging. It is sanitised, never trusted as a path;
 * - **target digest**: the identity of the exact bytes that were simulated, so a
 *   rerun of a changed target cannot land next to the old evidence;
 * - **run id**: one run, monotone in time and collision-resistant.
 *
 * The root is `<cwd>/.pi/artifacts/runs` by default: inside the project so the files
 * are reviewable, under the orchestration-carrier directory (`.pi/`) that a consuming
 * project ignores, and `.gitignore`d here so evidence never becomes a commit.
 *
 * It sits under `.pi/` because the simulator writes into the working tree of the
 * project it simulates: a top-level `artifacts/runs` made every consumer's
 * `biome`/`knip` gate refuse the simulator's own evidence (pi-workflow-simulator#105,
 * infra#46).
 */
import { randomUUID } from "node:crypto";
import { basename, extname, isAbsolute, join } from "node:path";

/**
 * Project-relative default artifacts directory (pi-workflow-simulator#105).
 *
 * Under `.pi/` on purpose: that is the orchestration-carrier directory a consuming
 * project already ignores, so a run never lands in a tree its own lint or unused-file
 * gate refuses. `.gitignore` and `biome.json` both ignore this exact path, and the
 * model-visible tool description quotes it through this constant rather than copying
 * it (a second literal is the tool saying something the writer does not do).
 */
export const ARTIFACTS_SUBDIR = ".pi/artifacts/runs";

/** The three files of one run, by role. */
const ARTIFACT_FILE_NAMES = {
  report: "report.json",
  trace: "trace.jsonl",
  summary: "summary.md",
} as const;

/** Absolute paths of one run's directory and of the three files inside it. */
export interface ReportLayout {
  readonly dir: string;
  readonly scenarioId: string;
  readonly targetDigest: string;
  readonly runId: string;
  readonly reportPath: string;
  readonly tracePath: string;
  readonly summaryPath: string;
}

const UNSAFE_PATH_CHARACTERS = /[^A-Za-z0-9._-]+/gu;
const TARGET_DIGEST = /^[0-9a-f]{64}$/u;

/** `<cwd>/.pi/artifacts/runs`, the default root of every run of this project. */
export function artifactsRootFor(cwd: string): string {
  if (!isAbsolute(cwd)) throw new TypeError(`artifacts root needs an absolute cwd, got "${cwd}"`);
  return join(cwd, ARTIFACTS_SUBDIR);
}

/**
 * Directory-safe id for a scenario file.
 *
 * The stem is kept as written for ordinary names; everything a shell would treat
 * specially (or Windows would reject) becomes `-`. An empty result is never
 * allowed to become the current directory.
 */
function scenarioIdFor(scenarioPath: string): string {
  const stem = basename(scenarioPath, extname(scenarioPath));
  const sanitised = stem.replace(UNSAFE_PATH_CHARACTERS, "-").replace(/^[.-]+/u, "").replace(/[.-]+$/u, "");
  return sanitised === "" ? "scenario" : sanitised;
}

/**
 * One run id: `20261110T040102345Z-1a2b3c4d`.
 *
 * The timestamp makes a directory listing chronological, the random suffix keeps
 * two runs started in the same millisecond distinct. Both parts are injectable so
 * a test can pin them instead of matching a pattern.
 */
export function newRunId(now: Date = new Date(), suffix: string = randomUUID().slice(0, 8)): string {
  const stamp = now.toISOString().replace(/[^0-9TZ]/gu, "");
  return `${stamp}-${suffix}`;
}

interface ReportLayoutInput {
  /** Absolute artifacts root (`<cwd>/.pi/artifacts/runs` unless a caller overrides it). */
  readonly root: string;
  readonly scenarioPath: string;
  readonly targetDigest: string;
  /** Test seam: a caller that must address a specific run directory. */
  readonly runId?: string;
  readonly now?: Date;
  readonly suffix?: string;
}

/** The one place that composes the artifact paths; nothing else builds them. */
export function reportLayout(input: ReportLayoutInput): ReportLayout {
  if (!isAbsolute(input.root)) throw new TypeError(`artifacts root must be absolute, got "${input.root}"`);
  if (!TARGET_DIGEST.test(input.targetDigest)) {
    throw new TypeError(`target digest must be a lowercase sha256 hex digest, got "${input.targetDigest}"`);
  }
  const scenarioId = scenarioIdFor(input.scenarioPath);
  const runId = input.runId ?? newRunId(input.now, input.suffix);
  if (runId === "" || runId.includes("/") || runId.includes("\\") || runId.startsWith(".")) {
    throw new TypeError(`run id must be one path segment, got "${runId}"`);
  }
  const dir = join(input.root, scenarioId, input.targetDigest, runId);
  return {
    dir,
    scenarioId,
    targetDigest: input.targetDigest,
    runId,
    reportPath: join(dir, ARTIFACT_FILE_NAMES.report),
    tracePath: join(dir, ARTIFACT_FILE_NAMES.trace),
    summaryPath: join(dir, ARTIFACT_FILE_NAMES.summary),
  };
}
