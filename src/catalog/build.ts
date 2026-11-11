/**
 * Catalog Index construction (delivery contract #45 section 3: "catalog.index.json
 * 构建期生成并校验 reference 唯一、路径和摘要").
 *
 * The builder reads the real bytes of every catalog document, derives the reference
 * from each document's own `meta` (never from its file name) and records the sha256
 * of that same snapshot. Two files claiming one reference is a promotion conflict,
 * so it is a refusal here rather than a "first match wins" index.
 *
 * The index it writes is still only a discovery aid: the run re-reads the bytes and
 * cross-checks them (see `verify.ts`), so a stale index fails closed.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { documentKindOf } from "../scenario/compile/selection.ts";
import { loadJsonScenarioPack } from "../scenario/compile/pack.ts";
import { loadJsonScenario } from "../scenario/json/load.ts";
import { pointerJoin, validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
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

/** One document's reference and digest, through the loader that owns each format. */
function entryOf(packageRoot: string, path: string): { readonly ok: true; readonly entry: CatalogIndexEntry } | { readonly ok: false; readonly issues: readonly ValidationIssue[] } {
  const relativePath = toPosix(relative(packageRoot, path));
  if (documentKindOf(path) === "pack") {
    const loaded = loadJsonScenarioPack({ path });
    if (!loaded.ok) return { ok: false, issues: loaded.issues };
    return { ok: true, entry: { reference: loaded.pack.reference, path: relativePath, sha256: loaded.pack.sha256 } };
  }
  const loaded = loadJsonScenario({ path });
  if (!loaded.ok) return { ok: false, issues: loaded.issues };
  return { ok: true, entry: { reference: loaded.scenario.identity.reference, path: relativePath, sha256: loaded.scenario.identity.sha256 } };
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
    const result = entryOf(input.packageRoot, file);
    if (!result.ok) {
      issues.push(...result.issues.map((issue) => ({ ...issue, message: `${toPosix(relative(input.packageRoot, file))}: ${issue.message}` })));
      continue;
    }
    entries.push(result.entry);
  }

  const seen = new Map<string, number>();
  entries.forEach((entry, index) => {
    const prior = seen.get(entry.reference);
    if (prior === undefined) {
      seen.set(entry.reference, index);
      return;
    }
    issues.push(
      validationIssue(
        "duplicate-selector",
        `reference "${entry.reference}" is claimed by both ${entries[prior]?.path} and ${entry.path}; two files cannot publish one logical identity`,
        pointerJoin("/scenarios", index),
      ),
    );
  });

  if (issues.length > 0) return { ok: false, issues };
  entries.sort((left, right) => (left.reference < right.reference ? -1 : left.reference > right.reference ? 1 : 0));
  return { ok: true, index: { indexVersion: 1, contractVersion: 2, scenarios: entries } };
}

/** Serializes an index exactly the way the builder emits it, so a writer has one format. */
export function renderCatalogIndex(index: CatalogIndex): string {
  return `${JSON.stringify(index, null, 2)}\n`;
}
