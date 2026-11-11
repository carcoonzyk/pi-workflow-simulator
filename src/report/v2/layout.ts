/**
 * Identity artifact layout for ReportV2 (identity #42 section 4).
 *
 * ```text
 * artifacts/runs/<sourceKind>/<scenario-ref-slug>/<scenarioSha256>/<targetSha256>/<run-id>/
 * ```
 *
 * Five segments, each present for one reason:
 *
 * - `sourceKind` keeps a draft's evidence away from a published catalog run even
 *   when the bytes are identical (promotion changes the profile, not the content);
 * - `scenario-ref-slug` is `<family>--<name>` (and `<family>--<carrier>--<case>` for
 *   a pack case), so two families sharing a name cannot share a directory;
 * - `scenarioSha256` is the content identity: editing the file changes the path;
 * - `targetSha256` splits evidence when only the simulated script moved;
 * - `runId` keeps two concurrent runs apart.
 *
 * This module is the *only* composer of those five segments. Everything downstream
 * (report assembly, write read-back, sanitize) takes the composed value, and the
 * read-back re-derives it from the on-disk report, so a hand-built path cannot
 * survive the write.
 */
import { isAbsolute, join } from "node:path";
import type { JsonScenarioIdentityV2 } from "../../scenario/json/types.ts";
import { newRunId } from "../layout.ts";

/** Project-relative default artifacts directory; `.gitignore` ignores it. */
export const V2_ARTIFACTS_SUBDIR = "artifacts/runs";

/** The three files of one run, by role (the same names ReportV1 uses). */
export const V2_ARTIFACT_FILE_NAMES = {
  report: "report.json",
  trace: "trace.jsonl",
  summary: "summary.md",
} as const;

export interface ReportLayoutV2 {
  readonly root: string;
  readonly dir: string;
  readonly sourceKind: JsonScenarioIdentityV2["sourceKind"];
  readonly refSlug: string;
  readonly scenarioSha256: string;
  readonly targetSha256: string;
  readonly runId: string;
  readonly reportPath: string;
  readonly tracePath: string;
  readonly summaryPath: string;
}

const SHA256_HEX = /^[0-9a-f]{64}$/u;
const UNSAFE_PATH_CHARACTERS = /[^A-Za-z0-9._-]+/gu;
const EDGE_DOTS_AND_DASHES = /^[.-]+|[.-]+$/gu;

/**
 * One path segment for `<family>/<name>` or `<family>/<carrier>--<case>`.
 *
 * Segments are sanitised and joined with `--`, which cannot occur inside a kebab
 * segment, so a validated reference maps to a slug injectively. An empty or
 * dot-only segment (".", "..") contributes nothing, so no input can produce a
 * traversal or an empty directory name.
 */
export function scenarioRefSlug(reference: string): string {
  const segments: string[] = [];
  for (const segment of reference.split("/")) {
    const safe = segment.replace(UNSAFE_PATH_CHARACTERS, "-").replace(EDGE_DOTS_AND_DASHES, "");
    if (safe !== "") segments.push(safe);
  }
  return segments.length === 0 ? "scenario" : segments.join("--");
}

export interface ReportLayoutV2Input {
  readonly root: string;
  readonly identity: JsonScenarioIdentityV2;
  readonly targetDigest: string;
  /** Test seam: a caller that must address a specific run directory. */
  readonly runId?: string;
  readonly now?: Date;
  readonly suffix?: string;
}

function requireDigest(value: string, field: string): void {
  if (!SHA256_HEX.test(value)) throw new TypeError(`${field} must be a lowercase sha256 hex digest, got "${value}"`);
}

/** The one place the five identity segments are composed. */
export function reportLayoutV2(input: ReportLayoutV2Input): ReportLayoutV2 {
  if (!isAbsolute(input.root)) throw new TypeError(`artifacts root must be absolute, got "${input.root}"`);
  requireDigest(input.identity.sha256, "scenario sha256");
  requireDigest(input.targetDigest, "target digest");
  if (input.identity.sourceKind !== "draft" && input.identity.sourceKind !== "catalog") {
    throw new TypeError(`sourceKind must be draft or catalog, got ${JSON.stringify(input.identity.sourceKind)}`);
  }
  const refSlug = scenarioRefSlug(input.identity.reference);
  const runId = input.runId ?? newRunId(input.now, input.suffix);
  if (runId === "" || runId.includes("/") || runId.includes("\\") || runId.startsWith(".")) {
    throw new TypeError(`run id must be one path segment, got "${runId}"`);
  }
  const dir = join(input.root, input.identity.sourceKind, refSlug, input.identity.sha256, input.targetDigest, runId);
  return {
    root: input.root,
    dir,
    sourceKind: input.identity.sourceKind,
    refSlug,
    scenarioSha256: input.identity.sha256,
    targetSha256: input.targetDigest,
    runId,
    reportPath: join(dir, V2_ARTIFACT_FILE_NAMES.report),
    tracePath: join(dir, V2_ARTIFACT_FILE_NAMES.trace),
    summaryPath: join(dir, V2_ARTIFACT_FILE_NAMES.summary),
  };
}
