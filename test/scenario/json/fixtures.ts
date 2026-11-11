import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Filesystem fixtures for the JSON scenario loader (lane A1,
 * pi-workflow-simulator#51).
 *
 * Every fixture is its own directory under /mnt/tmp (the design forbids /tmp,
 * matching the rest of this repository's tests). Scenarios are written at real
 * profile paths - `scenarios/drafts/...`, `scenarios/candidates/...`,
 * `scenarios/catalog/...` - because the validation profile is derived from the
 * realpath and must never be self-reported by the document.
 */
const TMP_BASE = "/mnt/tmp";

/** Absolute target path used by fixtures; it is never read by the loader. */
export const TARGET_PATH = "/mnt/tmp/pws-json-target.mjs";

export interface JsonScenarioFixture {
  readonly root: string;
  /** Writes `content` at `relativePath` (relative to the fixture root) and returns the absolute path. */
  write(relativePath: string, content: string | Uint8Array): string;
  /** Creates a symlink at `relativePath` pointing at `target` and returns the absolute link path. */
  link(target: string, relativePath: string): string;
  dispose(): void;
}

export function makeJsonScenarioFixture(prefix = "pws-json-scenario-"): JsonScenarioFixture {
  const root = realpathSync(mkdtempSync(join(TMP_BASE, prefix)));
  const write = (relativePath: string, content: string | Uint8Array): string => {
    const path = join(root, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  };
  return {
    root,
    write,
    link(target: string, relativePath: string): string {
      const path = join(root, relativePath);
      mkdirSync(dirname(path), { recursive: true });
      symlinkSync(target, path);
      return path;
    },
    dispose(): void {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Relative path of a draft under the profile root the loader reads. */
export const DRAFT_RELATIVE = "scenarios/drafts/incident/run-1/lost-verdict.scenario.json";
/** Same bytes, promotion-candidate location: catalog profile, catalog sourceKind. */
export const CANDIDATE_RELATIVE = "scenarios/candidates/workflow-closeout/lost-verdict.scenario.json";
/** Published catalog location. */
export const CATALOG_RELATIVE = "scenarios/catalog/workflow-closeout/lost-verdict.scenario.json";

/** Minimal valid draft envelope; every field is deliberate, not a sample. */
export function draftDocument(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    contractVersion: 2,
    meta: { family: "workflow-closeout", name: "lost-verdict", title: "Final verdict line lost" },
    target: { path: TARGET_PATH, sha256: "0".repeat(64) },
    args: { wave: "W1" },
    results: [{ when: { key: "worker", occurrence: 1 }, return: { ok: true } }],
    checks: [
      { name: "verdict-line-present", predicate: "output-contains", with: { text: "VERDICT: PASS" } },
      { name: "no-stalled-lane", predicate: "no-failed-call" },
    ],
    expect: { verdict: "PASS" },
    ...overrides,
  };
}

/**
 * Minimal valid catalog envelope: draft plus the three evidence fields.
 *
 * The target is spelled package-root-relative because a candidate or catalog
 * document may only reference an asset inside `scenarios/catalog` (W9/oracle
 * ruling); the file itself is written by whoever compiles the document.
 */
export function catalogDocument(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    ...draftDocument({ target: { path: "scenarios/catalog/workflow-closeout/targets/target.mjs", sha256: "0".repeat(64) } }),
    source: { kind: "incident", issues: ["pi-workflow-simulator#51"] },
    teeth: {
      controls: [
        {
          kind: "mutation",
          scenario: "workflow-closeout/lost-verdict",
          // In-memory label only (this fixture writes no catalog tree and no product
          // code stats `report`); see test/scenario/catalog-legs.test.ts for the
          // guard over the pointers that are really published.
          report: "scenarios/catalog/workflow-closeout/teeth/report.json",
          failedChecks: ["verdict-line-present"],
        },
      ],
    },
    reviewRef: { issue: "pi-workflow-simulator#51", comment: 12 },
    ...overrides,
  };
}

/** Raw JSON text of `value`, so tests can also write malformed bytes. */
export function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
