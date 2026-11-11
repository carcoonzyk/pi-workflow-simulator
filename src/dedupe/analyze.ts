/**
 * The duplicate analysis entry point (ticket #62).
 *
 * One call: walk -> group -> classify -> report. The report is returned, never
 * written to disk, and every input file is only ever read - contract #43 makes
 * merging a human decision, so an automated merge/delete path is out of scope by
 * design (the read-only leg of the suite fingerprints the tree before and after).
 */
import { classifyCases } from "./findings.ts";
import { groupCasesByPack } from "./groups.ts";
import { scanScenarioTree } from "./scan.ts";
import { DEDUPE_REPORT_VERSION, type DedupeAnalysis } from "./types.ts";

export interface AnalyzeScenarioTreeInput {
  /** Absolute path of the directory to analyze; it is walked recursively, read-only. */
  readonly root: string;
}

export function analyzeScenarioTree(input: AnalyzeScenarioTreeInput): DedupeAnalysis {
  const scanned = scanScenarioTree(input.root);
  if (!scanned.ok) return { status: "unreadable", issues: scanned.issues };

  return {
    status: "analyzed",
    report: {
      reportVersion: DEDUPE_REPORT_VERSION,
      root: scanned.root,
      scanned: { files: scanned.scan.files, cases: scanned.scan.cases.length },
      cases: scanned.scan.cases,
      groups: groupCasesByPack(scanned.scan.cases),
      findings: classifyCases(scanned.scan.cases),
      refusals: scanned.scan.refusals,
    },
  };
}
