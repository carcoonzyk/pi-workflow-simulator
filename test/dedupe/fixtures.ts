/**
 * Fixtures for the read-only duplicate analysis (lane B3, pi-workflow-simulator#62).
 *
 * Temporary roots come from one place: `PWS_TEST_TMP`, defaulting to
 * `/mnt/tmp/pws-tests`. This repository forbids `os.tmpdir()` (the host scratch
 * area is /mnt/tmp), so a test can never silently write somewhere the evidence
 * tree cannot see.
 *
 * Documents are written at real profile paths (`scenarios/drafts/...`,
 * `scenarios/catalog/...`) because the validation profile is derived from the
 * realpath and is never self-reported. The target script is a real file so the
 * target digest is a real sha256, but nothing ever executes it: the analysis is
 * read-only by contract.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  analyzeScenarioTree,
  type DedupeAnalysis,
  type DedupeCase,
  type DedupeFinding,
  type DedupeFindingKind,
  type DedupeReport,
} from "../../src/dedupe/index.ts";
import type { ValidationIssue } from "../../src/scenario/json/issues.ts";

export const PWS_TEST_TMP = process.env["PWS_TEST_TMP"] ?? "/mnt/tmp/pws-tests";

/** The fixture's target script; its bytes only ever supply a digest. */
const TARGET_SCRIPT = "return { verdict: \"PASS\" };\n";

/** Raw JSON text of `value`, matching the repository's one serializer. */
export function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function sha256Of(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** A check that reads the target's return value (real registry predicate). */
export function passCheck(name = "verdict-is-pass"): Record<string, unknown> {
  return { name, predicate: "result.field@1", with: { path: "/verdict", op: "equals", expected: "PASS" } };
}

/** A second, differently shaped check, so a merged case would be visible. */
export function countCheck(name = "launch-once"): Record<string, unknown> {
  return { name, predicate: "launch.count@1", with: { key: "a", expected: 1 } };
}

export interface PathFingerprint {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  /** Nanoseconds as a string: `bigint` does not survive `deepEqual` on every runner. */
  readonly mtimeNs: string;
  readonly ino: string;
}

/** Every file below `root`, with bytes, size, mtime and inode: the read-only proof. */
export function fingerprintTree(root: string): readonly PathFingerprint[] {
  const found: PathFingerprint[] = [];
  const visit = (directory: string): void => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : 1));
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
        continue;
      }
      const stat = statSync(absolute, { bigint: true });
      found.push({
        path: absolute,
        sha256: sha256Of(absolute),
        size: Number(stat.size),
        mtimeNs: stat.mtimeNs.toString(),
        ino: stat.ino.toString(),
      });
    }
  };
  visit(root);
  return found;
}

export interface DedupeFixture {
  /** realpath of the fixture root; `scenarios/drafts` lives below it. */
  readonly root: string;
  readonly targetPath: string;
  write(relativePath: string, value: unknown): string;
  writeRaw(relativePath: string, content: string): string;
  link(target: string, relativePath: string): string;
  pathOf(relativePath: string): string;
  single(overrides?: Readonly<Record<string, unknown>>): Record<string, unknown>;
  pack(cases: readonly Record<string, unknown>[], overrides?: Readonly<Record<string, unknown>>): Record<string, unknown>;
  packCase(name: string, overrides?: Readonly<Record<string, unknown>>): Record<string, unknown>;
  analyze(relativePath?: string): DedupeAnalysis;
  dispose(): void;
}

export function makeDedupeFixture(prefix = "b3-dedupe-"): DedupeFixture {
  mkdirSync(PWS_TEST_TMP, { recursive: true });
  const root = realpathSync(mkdtempSync(join(PWS_TEST_TMP, prefix)));
  const targetPath = join(root, "targets", "target.mjs");
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, TARGET_SCRIPT);
  const targetSha = sha256Of(targetPath);
  const pathOf = (relativePath: string): string => join(root, relativePath);
  let disposed = false;

  return {
    root,
    targetPath,
    pathOf,
    write(relativePath, value) {
      const path = pathOf(relativePath);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, json(value));
      return path;
    },
    writeRaw(relativePath, content) {
      const path = pathOf(relativePath);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
      return path;
    },
    link(target, relativePath) {
      const path = pathOf(relativePath);
      mkdirSync(dirname(path), { recursive: true });
      symlinkSync(target, path);
      return path;
    },
    single(overrides = {}) {
      return {
        contractVersion: 2,
        meta: { family: "workflow-closeout", name: "single-case", title: "Single draft scenario" },
        target: { path: targetPath, sha256: targetSha },
        args: { wave: "W1" },
        results: [{ when: { key: "a" }, return: { ok: true, output: "PASS" } }],
        checks: [passCheck()],
        expect: { verdict: "PASS" },
        ...overrides,
      };
    },
    pack(cases, overrides = {}) {
      return {
        contractVersion: 2,
        meta: { family: "workflow-closeout", carrier: "carrier-pack", title: "Two-case pack" },
        target: { path: targetPath, sha256: targetSha },
        args: { wave: "W1" },
        cases,
        ...overrides,
      };
    },
    packCase(name, overrides = {}) {
      return {
        name,
        title: `${name} case`,
        results: [{ when: { key: "a" }, return: { ok: true, output: "PASS" } }],
        checks: [passCheck()],
        expect: { verdict: "PASS" },
        ...overrides,
      };
    },
    analyze(relativePath = "scenarios") {
      return analyzeScenarioTree({ root: pathOf(relativePath) });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** The report of an analysis that must have run; an unreadable status fails the test. */
export function reportOf(analysis: DedupeAnalysis): DedupeReport {
  if (analysis.status !== "analyzed") {
    assert.fail(`expected an analyzed report, was unreadable: ${JSON.stringify(analysis.issues)}`);
  }
  return analysis.report;
}

/** The structured issues of an analysis that must have refused to run at all. */
export function unreadableOf(analysis: DedupeAnalysis): readonly ValidationIssue[] {
  if (analysis.status !== "unreadable") {
    assert.fail(`expected an unreadable directory, saw ${JSON.stringify(analysis.report.scanned)}`);
  }
  return analysis.issues;
}

/** Findings of one kind, narrowed: a report with the wrong kind cannot pass by accident. */
export function findingsOf<K extends DedupeFindingKind>(
  report: DedupeReport,
  kind: K,
): readonly Extract<DedupeFinding, { kind: K }>[] {
  return report.findings.filter((finding): finding is Extract<DedupeFinding, { kind: K }> => finding.kind === kind);
}

/** The single analyzed case with this effective reference. */
export function caseOf(report: DedupeReport, reference: string): DedupeCase {
  const matches = report.cases.filter((entry) => entry.reference === reference);
  assert.equal(matches.length, 1, `expected exactly one case for ${reference}, saw ${matches.length}`);
  return matches[0] as DedupeCase;
}

/** The exact case digest of one reference, read from the report (never recomputed). */
export function digestOf(report: DedupeReport, reference: string): string {
  return caseOf(report, reference).digest;
}

/** Issue codes in order, so a refusal census is one assertion. */
export function issueCodes(issues: readonly ValidationIssue[]): string[] {
  return issues.map((issue) => issue.code);
}

/** Issue pointers in order; the pointer is how a refusal names its field. */
export function issuePointers(issues: readonly ValidationIssue[]): string[] {
  return issues.map((issue) => issue.pointer);
}
