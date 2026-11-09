/**
 * Report writing and read-back (lane B2, pi-workflow-simulator#20 item 1; design #7
 * section 3: "路径必须指向实际存在的文件").
 *
 * A write is not evidence until it has been read again, so this module has two
 * halves and both must succeed:
 *
 * 1. **write** - create the run directory, then write the three files through a
 *    temporary name and rename, so a crash never leaves a half-written file under
 *    the final name, and an existing artifact is refused instead of overwritten
 *    (one run directory holds one run's evidence);
 * 2. **read back** - parse `report.json` and re-run the ReportV1 validator, re-check
 *    that the paths inside it are the three files just written and that their
 *    sequence numbers match the events handed in, then `stat` every path and
 *    require a regular non-empty file (the trace may legitimately be empty when the
 *    run made no calls).
 *
 * Any failure is a {@link ReportWriteError} with the stage it failed at, which the
 * caller turns into exit code 4 - never into a verdict.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { ReportV1 } from "../contracts/report.ts";
import { validateReportV1 } from "../contracts/report.ts";
import type { SimulationTraceEvent } from "../kernel/trace.ts";
import type { ReportLayout } from "./layout.ts";
import { ARTIFACT_FILE_NAMES } from "./layout.ts";
import { readTraceSequences, renderTraceLines } from "./trace-file.ts";

export type ReportWriteStage = "check" | "mkdir" | "write" | "readback" | "stat";

export class ReportWriteError extends Error {
  readonly stage: ReportWriteStage;
  readonly problems: readonly string[];

  constructor(stage: ReportWriteStage, problems: readonly string[]) {
    super(`report artifacts could not be written (${stage}): ${problems.join("; ")}`);
    this.name = "ReportWriteError";
    this.stage = stage;
    this.problems = problems;
  }
}

export interface WriteReportInput {
  readonly layout: ReportLayout;
  readonly report: ReportV1;
  readonly events: readonly SimulationTraceEvent[];
  readonly summary: string;
}

/** Write to a sibling temporary name, then rename: no partial file under the final name. */
function writeThroughTemp(path: string, content: string): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  renameSync(temporary, path);
}

function requireFile(path: string, role: keyof typeof ARTIFACT_FILE_NAMES, requireContent: boolean): void {
  let stats;
  try {
    stats = statSync(path);
  } catch (error) {
    throw new ReportWriteError("stat", [`${ARTIFACT_FILE_NAMES[role]} is not on disk at ${path}: ${error instanceof Error ? error.message : String(error)}`]);
  }
  if (!stats.isFile()) throw new ReportWriteError("stat", [`${ARTIFACT_FILE_NAMES[role]} is not a regular file: ${path}`]);
  if (requireContent && stats.size === 0) throw new ReportWriteError("stat", [`${ARTIFACT_FILE_NAMES[role]} is empty: ${path}`]);
}

/**
 * The read-back half, exported so a negative control can corrupt an artifact on disk
 * and hand the *same* verifier the file the writer produced (test/report/write.test.ts).
 * `writeReportArtifacts` is its only production caller; the integrated path is pinned
 * by the cases that make the writer itself refuse a report naming other paths.
 */
export function verifyWrittenArtifacts(layout: ReportLayout, expected: WriteReportInput): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(layout.reportPath, "utf8"));
  } catch (error) {
    throw new ReportWriteError("readback", [`${ARTIFACT_FILE_NAMES.report} could not be read back: ${error instanceof Error ? error.message : String(error)}`]);
  }
  const validation = validateReportV1(parsed);
  if (!validation.valid) {
    throw new ReportWriteError(
      "readback",
      validation.problems.map((problem) => `${ARTIFACT_FILE_NAMES.report} ${problem.path}: ${problem.message}`),
    );
  }
  const readBackReport = parsed as ReportV1;
  const expectedPaths = [
    [ARTIFACT_FILE_NAMES.report, readBackReport.artifacts.reportPath, layout.reportPath],
    [ARTIFACT_FILE_NAMES.trace, readBackReport.artifacts.tracePath, layout.tracePath],
    [ARTIFACT_FILE_NAMES.summary, readBackReport.artifacts.summaryPath, layout.summaryPath],
  ] as const;
  for (const [role, recorded, actual] of expectedPaths) {
    if (recorded !== actual) {
      throw new ReportWriteError("readback", [`${role} records ${recorded}, but this run wrote ${actual}`]);
    }
  }
  if (readBackReport.verdict !== expected.report.verdict) {
    throw new ReportWriteError("readback", [`the recorded verdict ${readBackReport.verdict} is not the one that was built`]);
  }

  let sequences: readonly number[];
  try {
    sequences = readTraceSequences(readFileSync(layout.tracePath, "utf8"));
  } catch (error) {
    throw new ReportWriteError("readback", [`${ARTIFACT_FILE_NAMES.trace} could not be read back: ${error instanceof Error ? error.message : String(error)}`]);
  }
  const expectedSequences = expected.events.map((event) => event.seq);
  if (sequences.length !== expectedSequences.length || sequences.some((seq, index) => seq !== expectedSequences[index])) {
    throw new ReportWriteError("readback", [
      `${ARTIFACT_FILE_NAMES.trace} has ${sequences.length} events, the run produced ${expectedSequences.length}`,
    ]);
  }

  const summary = readFileSync(layout.summaryPath, "utf8");
  if (!summary.startsWith("# Simulation summary")) {
    throw new ReportWriteError("readback", [`${ARTIFACT_FILE_NAMES.summary} does not start with the summary heading`]);
  }
}

/** Writes and verifies the three artifacts; returns the paths it proved exist. */
export function writeReportArtifacts(input: WriteReportInput): ReportV1["artifacts"] {
  const { layout } = input;
  for (const path of [layout.reportPath, layout.tracePath, layout.summaryPath]) {
    if (existsSync(path)) throw new ReportWriteError("check", [`refusing to overwrite an existing artifact: ${path}`]);
  }

  try {
    mkdirSync(layout.dir, { recursive: true });
  } catch (error) {
    throw new ReportWriteError("mkdir", [`${layout.dir} could not be created: ${error instanceof Error ? error.message : String(error)}`]);
  }

  try {
    writeThroughTemp(layout.tracePath, renderTraceLines(input.events));
    writeThroughTemp(layout.summaryPath, input.summary);
    // The report is written last: it is the record that names the other two.
    writeThroughTemp(layout.reportPath, `${JSON.stringify(input.report, null, 2)}\n`);
  } catch (error) {
    if (error instanceof ReportWriteError) throw error;
    throw new ReportWriteError("write", [`one of the artifacts could not be written: ${error instanceof Error ? error.message : String(error)}`]);
  }

  verifyWrittenArtifacts(layout, input);

  requireFile(layout.reportPath, "report", true);
  requireFile(layout.summaryPath, "summary", true);
  // An empty event stream is a real (if unusual) run: no launch ever happened, so
  // the file must exist and be empty rather than be declared missing.
  requireFile(layout.tracePath, "trace", false);

  return { reportPath: layout.reportPath, tracePath: layout.tracePath, summaryPath: layout.summaryPath };
}
