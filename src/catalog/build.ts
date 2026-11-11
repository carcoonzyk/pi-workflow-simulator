/**
 * Catalog Index construction (contract #43 section 2: "catalog.index 每项增加 case：
 * 单场景 case=meta.name，pack case=case.name"; contract #45 section 3: "构建期生成并
 * 校验 reference 唯一、路径和摘要").
 *
 * The builder reads the real bytes of every catalog document, derives the reference
 * and the case from each document's own `meta` (never from its file name) and
 * records the sha256 of that same snapshot. A pack contributes **one row per case**,
 * all sharing the pack's path and digest - that is the only shape in which
 * `catalogId=<family>/<carrier>--<case>` can be resolved.
 *
 * Two rows claiming one effective reference is a promotion conflict, so it is a
 * refusal here rather than a "first match wins" index. The index is still only a
 * discovery aid: the run re-reads the bytes and cross-checks them (`verify.ts`), so
 * a stale index fails closed.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { documentKindOf } from "../scenario/compile/selection.ts";
import { loadJsonScenarioPack, packCaseNames } from "../scenario/compile/pack.ts";
import { loadJsonScenario } from "../scenario/json/load.ts";
import { pointerJoin, validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import { effectiveReference } from "./document.ts";
import type { CatalogIndex, CatalogIndexEntry } from "./types.ts";

export type CatalogBuildResult =
  | { readonly ok: true; readonly index: CatalogIndex }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export interface CatalogBuildInput {
  readonly packageRoot: string;
  readonly catalogRoot: string;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toPosix(value: string): string {
  return value.split(sep).join("/");
}

/** Every catalog document, recursively; the index itself and other files are ignored. */
function catalogFiles(catalogRoot: string): readonly string[] {
  const found: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && documentKindOf(absolute) !== null) found.push(absolute);
    }
  };
  visit(catalogRoot);
  return found.sort();
}

type EntryResult =
  | { readonly ok: true; readonly entries: readonly CatalogIndexEntry[] }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** One document's rows, through the loader that owns each format. */
function entriesOf(packageRoot: string, path: string): EntryResult {
  const relativePath = toPosix(relative(packageRoot, path));
  if (documentKindOf(path) === "pack") {
    const loaded = loadJsonScenarioPack({ path });
    if (!loaded.ok) return { ok: false, issues: loaded.issues };
    const cases = packCaseNames(loaded.pack);
    if (cases.length === 0) {
      return {
        ok: false,
        issues: [validationIssue("invalid-value", "a catalog pack must declare at least one selectable case", "/cases")],
      };
    }
    return {
      ok: true,
      entries: [...cases]
        .sort()
        .map((caseName) => ({ reference: loaded.pack.reference, path: relativePath, sha256: loaded.pack.sha256, case: caseName })),
    };
  }
  const loaded = loadJsonScenario({ path });
  if (!loaded.ok) return { ok: false, issues: loaded.issues };
  const identity = loaded.scenario.identity;
  return { ok: true, entries: [{ reference: identity.reference, path: relativePath, sha256: identity.sha256, case: loaded.scenario.document.meta.name }] };
}

export function buildCatalogIndex(input: CatalogBuildInput): CatalogBuildResult {
  let files: readonly string[];
  try {
    if (!existsSync(input.catalogRoot)) throw new Error("the directory does not exist");
    files = catalogFiles(input.catalogRoot);
  } catch (error) {
    return {
      ok: false,
      issues: [validationIssue("unreadable-source", `the catalog directory ${input.catalogRoot} cannot be read: ${messageOf(error)}`, "")],
    };
  }

  const issues: ValidationIssue[] = [];
  const entries: CatalogIndexEntry[] = [];
  for (const file of files) {
    const result = entriesOf(input.packageRoot, file);
    if (!result.ok) {
      issues.push(...result.issues.map((issue) => ({ ...issue, message: `${toPosix(relative(input.packageRoot, file))}: ${issue.message}` })));
      continue;
    }
    entries.push(...result.entries);
  }

  const seen = new Map<string, number>();
  entries.forEach((entry, index) => {
    const effective = effectiveReference(entry);
    const prior = seen.get(effective);
    if (prior === undefined) {
      seen.set(effective, index);
      return;
    }
    issues.push(
      validationIssue(
        "duplicate-selector",
        `reference "${effective}" is claimed by both ${entries[prior]?.path} and ${entry.path}; two files cannot publish one logical identity`,
        pointerJoin("/scenarios", index),
      ),
    );
  });

  if (issues.length > 0) return { ok: false, issues };
  entries.sort((left, right) =>
    left.reference === right.reference
      ? left.case < right.case
        ? -1
        : left.case > right.case
          ? 1
          : 0
      : left.reference < right.reference
        ? -1
        : 1,
  );
  return { ok: true, index: { indexVersion: 1, contractVersion: 2, scenarios: entries } };
}

/** Serializes an index exactly the way the builder emits it, so a writer has one format. */
export function renderCatalogIndex(index: CatalogIndex): string {
  return `${JSON.stringify(index, null, 2)}\n`;
}
