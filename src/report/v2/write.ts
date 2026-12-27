/**
 * Write + read-back of the three ReportV2 artifacts (identity #42 section 4).
 *
 * The writer is deliberately boring (temp file then rename, refuse to overwrite);
 * the read-back is where the ticket's invariants live:
 *
 * - parse the report again and run the full {@link validateReportV2};
 * - require the on-disk `scenario` (and `preflight.scenario`) to be **deep equal**
 *   to the identity that was in memory when the run happened. Nothing is re-read
 *   from the scenario file: a file edited after the run cannot be allowed to
 *   invalidate, or rewrite, the evidence of the run that already finished;
 * - require the recorded artifact paths to be exactly the three files just written,
 *   which - together with the identity equality above - is what binds the evidence
 *   to the identity directory: `reportLayoutV2` is the only composer, and
 *   `buildReportV2` already refused a layout that disagrees with the identity.
 *
 * Any failure is a {@link ReportWriteErrorV2} with the stage it failed at, which
 * the caller maps to exit code 4 (`report-failed`), never to a verdict.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { ReportArtifacts } from "../../contracts/report.ts";
import type { SimulationTraceEvent } from "../../kernel/trace.ts";
import { deepEqualJson } from "../../predicates/field-assertion.ts";
import { V2_ARTIFACT_FILE_NAMES, type ReportLayoutV2 } from "./layout.ts";
import { readTraceSequences, renderTraceLines } from "../trace-file.ts";
import type { ReportV2 } from "./types.ts";
import { validateReportV2 } from "./validate.ts";

type ReportWriteStageV2 = "check" | "mkdir" | "write" | "readback" | "stat";

class ReportWriteErrorV2 extends Error {
  readonly stage: ReportWriteStageV2;
  readonly problems: readonly string[];

  constructor(stage: ReportWriteStageV2, problems: readonly string[]) {
    super(`report artifacts could not be written (${stage}): ${problems.join("; ")}`);
    this.name = "ReportWriteErrorV2";
    this.stage = stage;
    this.problems = problems;
  }
}

export interface WriteReportInputV2 {
  readonly layout: ReportLayoutV2;
  readonly report: ReportV2;
  readonly events: readonly SimulationTraceEvent[];
  readonly summary: string;
}

function writeThroughTemp(path: string, content: string): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  renameSync(temporary, path);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireFile(path: string, role: keyof typeof V2_ARTIFACT_FILE_NAMES, requireContent: boolean): void {
  let stats;
  try {
    stats = statSync(path);
  } catch (error) {
    throw new ReportWriteErrorV2("stat", [`${V2_ARTIFACT_FILE_NAMES[role]} is not on disk at ${path}: ${messageOf(error)}`]);
  }
  if (!stats.isFile()) throw new ReportWriteErrorV2("stat", [`${V2_ARTIFACT_FILE_NAMES[role]} is not a regular file: ${path}`]);
  if (requireContent && stats.size === 0) throw new ReportWriteErrorV2("stat", [`${V2_ARTIFACT_FILE_NAMES[role]} is empty: ${path}`]);
}

/**
 * The read-back half. Module-internal since pi-workflow-simulator#95: its only caller
 * is `writeReportV2Artifacts`, and a caller that could hand it a corrupted file would
 * have to skip the writer that produced the evidence (the refusals it raises are what
 * the write entry turns into exit 4 `report-failed`).
 */
function verifyReportV2Artifacts(layout: ReportLayoutV2, expected: WriteReportInputV2): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(layout.reportPath, "utf8"));
  } catch (error) {
    throw new ReportWriteErrorV2("readback", [`${V2_ARTIFACT_FILE_NAMES.report} could not be read back: ${messageOf(error)}`]);
  }
  const validation = validateReportV2(parsed);
  if (!validation.valid) {
    throw new ReportWriteErrorV2(
      "readback",
      validation.problems.map((problem) => `${V2_ARTIFACT_FILE_NAMES.report} ${problem.path}: ${problem.message}`),
    );
  }
  const readBack = parsed as ReportV2;
  if (!deepEqualJson(readBack.scenario, expected.report.scenario)) {
    throw new ReportWriteErrorV2("readback", ["the recorded scenario identity is not the one this run read"]);
  }
  if (!deepEqualJson(readBack.preflight.scenario, expected.report.scenario)) {
    throw new ReportWriteErrorV2("readback", ["the recorded preflight identity is not the one this run read"]);
  }
  const recorded = [
    [V2_ARTIFACT_FILE_NAMES.report, readBack.artifacts.reportPath, layout.reportPath],
    [V2_ARTIFACT_FILE_NAMES.trace, readBack.artifacts.tracePath, layout.tracePath],
    [V2_ARTIFACT_FILE_NAMES.summary, readBack.artifacts.summaryPath, layout.summaryPath],
  ] as const;
  for (const [role, recordedPath, actualPath] of recorded) {
    if (recordedPath !== actualPath) throw new ReportWriteErrorV2("readback", [`${role} records ${recordedPath}, but this run wrote ${actualPath}`]);
  }
  if (readBack.verdict !== expected.report.verdict) {
    throw new ReportWriteErrorV2("readback", [`the recorded verdict ${readBack.verdict} is not the one that was built`]);
  }

  let sequences: readonly number[];
  try {
    sequences = readTraceSequences(readFileSync(layout.tracePath, "utf8"));
  } catch (error) {
    throw new ReportWriteErrorV2("readback", [`${V2_ARTIFACT_FILE_NAMES.trace} could not be read back: ${messageOf(error)}`]);
  }
  const expectedSequences = expected.events.map((event) => event.seq);
  if (sequences.length !== expectedSequences.length || sequences.some((seq, index) => seq !== expectedSequences[index])) {
    throw new ReportWriteErrorV2("readback", [`${V2_ARTIFACT_FILE_NAMES.trace} has ${sequences.length} events, the run produced ${expectedSequences.length}`]);
  }

  const summary = readFileSync(layout.summaryPath, "utf8");
  if (!summary.startsWith("# Simulation summary")) {
    throw new ReportWriteErrorV2("readback", [`${V2_ARTIFACT_FILE_NAMES.summary} does not start with the summary heading`]);
  }
  for (const fact of [readBack.scenario.reference, readBack.scenario.sha256, readBack.target.sha256]) {
    if (!summary.includes(fact)) throw new ReportWriteErrorV2("readback", [`${V2_ARTIFACT_FILE_NAMES.summary} does not quote ${fact}`]);
  }
}

/** Writes and verifies the three artifacts; returns the paths it proved exist. */
export function writeReportV2Artifacts(input: WriteReportInputV2): ReportArtifacts {
  const { layout } = input;
  for (const path of [layout.reportPath, layout.tracePath, layout.summaryPath]) {
    if (existsSync(path)) throw new ReportWriteErrorV2("check", [`refusing to overwrite an existing artifact: ${path}`]);
  }

  try {
    mkdirSync(layout.dir, { recursive: true });
  } catch (error) {
    throw new ReportWriteErrorV2("mkdir", [`${layout.dir} could not be created: ${messageOf(error)}`]);
  }

  try {
    writeThroughTemp(layout.tracePath, renderTraceLines(input.events));
    writeThroughTemp(layout.summaryPath, input.summary);
    // The report is written last: it is the record that names the other two.
    writeThroughTemp(layout.reportPath, `${JSON.stringify(input.report, null, 2)}\n`);
  } catch (error) {
    if (error instanceof ReportWriteErrorV2) throw error;
    throw new ReportWriteErrorV2("write", [`one of the artifacts could not be written: ${messageOf(error)}`]);
  }

  verifyReportV2Artifacts(layout, input);

  requireFile(layout.reportPath, "report", true);
  requireFile(layout.summaryPath, "summary", true);
  requireFile(layout.tracePath, "trace", false);

  return { reportPath: layout.reportPath, tracePath: layout.tracePath, summaryPath: layout.summaryPath };
}
