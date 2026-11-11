/**
 * Fixtures for the promotion lane (pi-workflow-simulator#61).
 *
 * A promotion fixture is a **real package tree**: its own target script, its own
 * agents/home directory and documents written at real profile paths, so a teeth
 * rerun is an actual simulation through A1/A2/A3 instead of a stub that returns the
 * failure set the test wanted to see.
 *
 * Two identities are kept apart on purpose: the *candidate* (what is being
 * promoted) and the *witness* (a catalog scenario that really fails a check, so a
 * teeth control has something to reproduce).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { JsonScenarioCheck } from "../../src/scenario/json/types.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import type { CatalogSnapshot } from "../../src/lifecycle/staging.ts";
import { snapshotCatalog } from "../../src/lifecycle/staging.ts";
import type { ReviewComment, ReviewSource, TeethRunResult, TeethRunner } from "../../src/lifecycle/types.ts";
import { catalogEvidence, makeV2Fixture, type V2Fixture } from "../report/v2-fixtures.ts";

export const TEST_TMP = process.env["PWS_TEST_TMP"] ?? "/mnt/tmp/pws-tests";
export const REVIEW_ISSUE = "pi-workflow-simulator#61";
export const WITNESS_REFERENCE = "workflow-closeout/witness-case";

/** The one check name the witness really fails. */
export const FAILING_CHECK = "verdict-is-pass";

export interface PromotionFixture extends V2Fixture {
  readonly candidatesRoot: string;
  /** Writes a candidate document and returns its absolute path. */
  writeCandidate(relativeUnderCandidates: string, value: unknown): string;
  /** A candidate document body that satisfies the catalog profile. */
  candidate(overrides?: Record<string, unknown>): Record<string, unknown>;
  /** Teeth that point at the real witness, so a rerun reproduces the failure. */
  teethFor(reference?: string, failedChecks?: readonly string[]): Record<string, unknown>;
  /** A real A3 rerun of one teeth target; the gate hashes the file around it. */
  readonly runTeeth: TeethRunner;
  sha256Of(path: string): string;
  bytesOf(path: string): Buffer;
  /** Absolute path of a fixture file. */
  pathOf(relativePath: string): string;
  snapshot(): CatalogSnapshot;
  /** Every file under the package root, relative and sorted (staging residue check). */
  tree(): readonly string[];
  dispose(): void;
}

/**
 * A catalog scenario that really fails `verdict-is-pass`: the target's child
 * answers "FAIL", so the check on the returned value fails and the verdict is
 * VIOLATION with exactly that one failed check.
 */
export function witnessDocument(base: V2Fixture): Record<string, unknown> {
  return {
    ...base.base.single({
      meta: { family: "workflow-closeout", name: "witness-case", title: "Teeth witness" },
      results: [{ when: { key: "a" }, return: { ok: true, output: "FAIL" } }],
      checks: [passCheck()],
      expect: { verdict: "VIOLATION", failedChecks: [FAILING_CHECK] },
    }),
    ...catalogEvidence({
      source: { kind: "synthetic", rationale: "the child output was flipped to FAIL so the pass check fails" },
      teeth: {
        controls: [
          {
            kind: "mutation",
            scenario: WITNESS_REFERENCE,
            // An in-memory *label*, not a published asset: this fixture never writes a
            // catalog tree, and `src/lifecycle/teeth.ts` never stats `report`. The guard
            // for real pointers is `test/scenario/catalog-legs.test.ts`, which walks the
            // documents that are actually on disk.
            report: "scenarios/catalog/workflow-closeout/teeth/witness.json",
            failedChecks: [FAILING_CHECK],
          },
        ],
      },
      reviewRef: { issue: REVIEW_ISSUE, comment: 99 },
    }),
  };
}

export function passCheck(): JsonScenarioCheck {
  return { name: FAILING_CHECK, predicate: "result.field@1", with: { path: "/verdict", op: "equals", expected: "PASS" } };
}

export function makePromotionFixture(): PromotionFixture {
  const fixture = makeV2Fixture();
  const candidatesRoot = join(fixture.packageRoot, "scenarios", "candidates");
  const catalogRoot = fixture.catalogRoot;
  mkdirSync(candidatesRoot, { recursive: true });
  mkdirSync(catalogRoot, { recursive: true });
  fixture.base.write("scenarios/catalog/workflow-closeout/witness-case.scenario.json", witnessDocument(fixture));

  const sha256Of = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

  const teethFor = (reference = WITNESS_REFERENCE, failedChecks: readonly string[] = [FAILING_CHECK]): Record<string, unknown> => ({
    controls: [
      {
        kind: "mutation",
        scenario: reference,
        // Same in-memory label as `witnessDocument`; see the note there.
        report: "scenarios/catalog/workflow-closeout/teeth/witness.json",
        failedChecks: [...failedChecks],
      },
    ],
  });

  const runTeeth: TeethRunner = async (target) => {
    const ran = await runJsonScenarioCase({
      path: target.path,
      ...(target.caseName === null ? {} : { case: target.caseName }),
      cwd: fixture.base.cwd,
      homeDir: fixture.base.homeDir,
      env: {},
    });
    if (ran.status === "ran") {
      return { ok: true, verdict: ran.result.run.verdict, failedChecks: ran.result.run.expectation.failedChecks };
    }
    const failure: TeethRunResult = {
      ok: false,
      refusal: { code: "teeth-run-failed", message: `the rerun refused to start: ${ran.status}`, path: target.path },
    };
    return failure;
  };

  return {
    ...fixture,
    candidatesRoot,
    writeCandidate(relativeUnderCandidates: string, value: unknown): string {
      return fixture.base.write(`scenarios/candidates/${relativeUnderCandidates}`, value);
    },
    candidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      // The catalog-profile fields are applied *after* the envelope so a test can
      // override the teeth; the document still has to satisfy the catalog profile.
      return {
        ...fixture.base.single(overrides),
        ...catalogEvidence({
          source: { kind: "incident", issues: [REVIEW_ISSUE] },
          teeth: overrides["teeth"] ?? teethFor(),
          reviewRef: { issue: REVIEW_ISSUE, comment: 41 },
        }),
      };
    },
    teethFor,
    runTeeth,
    sha256Of,
    bytesOf: (path: string): Buffer => readFileSync(path),
    pathOf: (relativePath: string): string => fixture.base.pathOf(relativePath),
    snapshot: (): CatalogSnapshot => snapshotCatalog(catalogRoot),
    tree(): readonly string[] {
      const base = fixture.packageRoot;
      const found: string[] = [];
      const visit = (directory: string): void => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          const absolute = join(directory, entry.name);
          if (entry.isDirectory()) visit(absolute);
          else found.push(relative(base, absolute).split("\\").join("/"));
        }
      };
      visit(base);
      return found.sort();
    },
    dispose: () => fixture.dispose(),
  };
}

/** A review comment body in the strict grammar the gate reads. */
export function reviewBody(input: { round: number; sha256: string; verdict: "PASS" | "FAIL" | "PENDING" }): string {
  return [
    "## Review",
    "",
    `REVIEW ROUND: ${input.round}`,
    `REVIEW SHA256: ${input.sha256}`,
    `VERDICT: ${input.verdict}`,
    "",
    "evidence: /mnt/tmp/evidence/...",
  ].join("\n");
}

export function reviewComment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return { id: 41, issue: REVIEW_ISSUE, author: "reviewer", body: reviewBody({ round: 1, sha256: "0".repeat(64), verdict: "PASS" }), ...overrides };
}

/** A review source that answers with exactly these comments. */
export function threadOf(...comments: readonly ReviewComment[]): ReviewSource {
  return () => ({ ok: true, comments: [...comments] });
}

/** One reviewer comment bound to these bytes; the shape the gate accepts. */
export function reviewFor(
  sha256: string,
  overrides: { readonly round?: number; readonly verdict?: "PASS" | "FAIL" | "PENDING"; readonly author?: string; readonly id?: number } = {},
): ReviewSource {
  return threadOf(
    reviewComment({
      ...(overrides.id === undefined ? {} : { id: overrides.id }),
      ...(overrides.author === undefined ? {} : { author: overrides.author }),
      body: reviewBody({ round: overrides.round ?? 1, sha256, verdict: overrides.verdict ?? "PASS" }),
    }),
  );
}

export function writeFileBytes(path: string, bytes: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}
