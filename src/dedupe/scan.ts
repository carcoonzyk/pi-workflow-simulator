/**
 * Read-only walk over a scenario tree (ticket #62).
 *
 * The scan reads bytes through the same loaders `validate`/`run` use
 * (`compileScenarioCase` for a single document, `buildScenarioPack` for every case
 * of a pack), so a report can never see a case the simulator would refuse, and a
 * refusal keeps the loader's own code and JSON pointer.
 *
 * Nothing is written, cached or memoized across files: every entry is read once,
 * digested once, and the two report rows a pack contributes both point at the same
 * `scenarioSha256` (contract #43: cases share the pack bytes, which is expected).
 */
import { readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { buildScenarioPack, compileScenarioCase } from "../scenario/compile/build.ts";
import { documentKindOf } from "../scenario/compile/selection.ts";
import type { ScenarioCompileOutcome, ScenarioPackBuildOutcome } from "../scenario/compile/types.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import { caseFacts } from "./case-facts.ts";
import type { DedupeCase, DedupeDocumentKind, DedupeRefusal } from "./types.ts";

export interface DedupeScan {
  /** Documents walked, refused ones included: the denominator of the census. */
  readonly files: number;
  readonly cases: readonly DedupeCase[];
  readonly refusals: readonly DedupeRefusal[];
}

export type DedupeScanOutcome =
  | { readonly ok: true; readonly root: string; readonly scan: DedupeScan }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A symlink that points at a directory is a directory to walk, not a document. */
function isDirectory(absolute: string): boolean {
  try {
    return statSync(absolute).isDirectory();
  } catch {
    // A broken link is not a directory: it falls through to the document branch,
    // where the loader refuses it by name (`unreadable-source`) instead of the walk
    // pretending the entry does not exist.
    return false;
  }
}

/**
 * Every `*.scenario.json` / `*.pack.json` below `root`, sorted for a stable report.
 *
 * Each *directory* is walked at most once per realpath. That single rule buys both
 * halves of "no silent skip": a subtree reached only through a symlink is analyzed
 * (it is not ignored), and a link cycle terminates instead of descending forever.
 * File entries are deliberately **not** collapsed: two names for one document are
 * exactly the `path-and-case` collision an index must not publish twice, so both
 * entries are reported and the identity layer decides.
 */
function scenarioFiles(root: string): readonly string[] {
  const found: string[] = [];
  const visited = new Set<string>();
  const visit = (directory: string): void => {
    const real = realpathSync(directory);
    if (visited.has(real)) return;
    visited.add(real);
    for (const entry of readdirSync(real, { withFileTypes: true })) {
      const absolute = join(real, entry.name);
      if (entry.isDirectory() || (entry.isSymbolicLink() && isDirectory(absolute))) {
        visit(absolute);
        continue;
      }
      if (documentKindOf(absolute) !== null) found.push(absolute);
    }
  };
  visit(root);
  // Path strings: the comparison is lexical on purpose, so two runs over one tree
  // produce the same order (and therefore the same report).
  return found.sort((left, right) => (left < right ? -1 : 1));
}

/**
 * The two non-`compiled` outcomes as one issue list.
 *
 * A scan never selects a case, so the usage codes ("case required", "unknown
 * case") cannot arise from it; the mapping still exists so the union is total
 * rather than silently dropping a refusal class.
 */
function compileIssues(outcome: Exclude<ScenarioCompileOutcome, { status: "compiled" }>): readonly ValidationIssue[] {
  return outcome.status === "invalid" ? outcome.issues : [validationIssue("invalid-value", outcome.usage.message, "")];
}

function buildIssues(outcome: Exclude<ScenarioPackBuildOutcome, { status: "built" }>): readonly ValidationIssue[] {
  return outcome.status === "invalid" ? outcome.issues : [validationIssue("invalid-value", outcome.usage.message, "")];
}

function refusal(
  file: string,
  kind: DedupeDocumentKind,
  caseName: string | null,
  caseIndex: number | null,
  issues: readonly ValidationIssue[],
): DedupeRefusal {
  return { file, kind, caseName, caseIndex, issues };
}

function scanSingle(file: string, cases: DedupeCase[], refusals: DedupeRefusal[]): void {
  const outcome = compileScenarioCase({ path: file });
  if (outcome.status !== "compiled") {
    refusals.push(refusal(file, "single", null, null, compileIssues(outcome)));
    return;
  }
  const facts = caseFacts(outcome.scenario);
  if (!facts.ok) {
    refusals.push(refusal(file, "single", null, null, facts.issues));
    return;
  }
  cases.push(facts.case);
}

function scanPack(file: string, cases: DedupeCase[], refusals: DedupeRefusal[]): void {
  const outcome = buildScenarioPack({ path: file });
  if (outcome.status !== "built") {
    refusals.push(refusal(file, "pack", null, null, buildIssues(outcome)));
    return;
  }
  for (const entry of outcome.build.cases) {
    if (entry.status !== "compiled") {
      refusals.push(refusal(file, "pack", entry.caseName, entry.index, entry.issues));
      continue;
    }
    const facts = caseFacts(entry.scenario);
    if (!facts.ok) {
      refusals.push(refusal(file, "pack", entry.caseName, entry.index, facts.issues));
      continue;
    }
    cases.push(facts.case);
  }
}

export function scanScenarioTree(root: string): DedupeScanOutcome {
  if (root.trim().length === 0 || !isAbsolute(root)) {
    return {
      ok: false,
      issues: [validationIssue("invalid-path", `the analyzed directory must be a non-empty absolute path, got ${JSON.stringify(root)}`, "")],
    };
  }

  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch (error) {
    return {
      ok: false,
      issues: [validationIssue("unreadable-source", `cannot resolve ${JSON.stringify(root)}: ${describe(error)}`, "")],
    };
  }

  let files: readonly string[];
  try {
    files = scenarioFiles(realRoot);
  } catch (error) {
    return {
      ok: false,
      issues: [validationIssue("unreadable-source", `cannot walk ${JSON.stringify(realRoot)}: ${describe(error)}`, "")],
    };
  }

  const cases: DedupeCase[] = [];
  const refusals: DedupeRefusal[] = [];
  for (const file of files) {
    if (documentKindOf(file) === "pack") scanPack(file, cases, refusals);
    else scanSingle(file, cases, refusals);
  }
  return { ok: true, root: realRoot, scan: { files: files.length, cases, refusals } };
}
