import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildCatalogIndex } from "../catalog/build.ts";
import { effectiveReference, resolveEntryPath } from "../catalog/document.ts";
import { isPackPath } from "../catalog/types.ts";
import { loadJsonScenarioPack, packCaseNames } from "../scenario/compile/pack.ts";
import { packCaseReference } from "../scenario/compile/reference.ts";
import { documentKindOf } from "../scenario/compile/selection.ts";
import { loadJsonScenario } from "../scenario/json/load.ts";
import { granted, messageOf, refusal, refused } from "./refusal.ts";
import type { LifecycleResult, ScenarioLocator, TeethTarget } from "./types.ts";

/**
 * Where a reference lives (lifecycle #40 sections 1-2; ticket #61).
 *
 * Two directories can publish a document: the catalog (already promoted, indexed by
 * A4) and the candidates of the promotion branch (not indexed yet, read here). The
 * **same** scan answers both questions the gate needs - "does this reference already
 * exist?" for the conflict check, and "which file does this teeth control name?" for
 * the rerun - because two scans would be two chances to disagree.
 *
 * A candidate that cannot be parsed contributes no reference: an unreadable file
 * cannot claim an identity, and it will be refused as invalid the moment somebody
 * tries to promote it.
 */
export interface LocatorInput {
  /** Promotion worktree root; catalog index paths are relative to it. */
  readonly packageRoot: string;
  readonly candidatesRoot: string;
  readonly catalogRoot: string;
}

/** One published reference and the exact file that holds it. */
export interface ScenarioDirectoryEntry extends TeethTarget {
  readonly sha256: string;
}

function entriesOfDocument(path: string): readonly ScenarioDirectoryEntry[] {
  if (documentKindOf(path) === "pack") {
    const loaded = loadJsonScenarioPack({ path });
    if (!loaded.ok) return [];
    const { family, carrier } = loaded.pack.meta;
    return packCaseNames(loaded.pack).map((caseName) => ({
      reference: packCaseReference(family, carrier, caseName),
      path: loaded.pack.path,
      caseName,
      sha256: loaded.pack.sha256,
    }));
  }
  const loaded = loadJsonScenario({ path });
  if (!loaded.ok) return [];
  return [{ reference: loaded.scenario.identity.reference, path: loaded.scenario.identity.path, caseName: null, sha256: loaded.scenario.identity.sha256 }];
}

/** Every document the catalog publishes, through A4's index builder (one source of truth). */
export function scanCatalog(input: LocatorInput): LifecycleResult<readonly ScenarioDirectoryEntry[]> {
  if (!existsSync(input.catalogRoot)) return granted([]);
  const built = buildCatalogIndex({ packageRoot: input.packageRoot, catalogRoot: input.catalogRoot });
  if (!built.ok) {
    const described = built.issues.map((issue) => `${issue.code} ${issue.pointer}: ${issue.message}`).join("; ");
    return refused(refusal("catalog-unreadable", `the catalog at ${input.catalogRoot} cannot be indexed: ${described}`, input.catalogRoot));
  }
  const entries: ScenarioDirectoryEntry[] = [];
  for (const entry of built.index.scenarios) {
    let path: string;
    try {
      path = resolveEntryPath(input.packageRoot, entry.path);
    } catch (error) {
      return refused(refusal("catalog-unreadable", `the catalog index names ${entry.path}: ${messageOf(error)}`, entry.path));
    }
    entries.push({ reference: effectiveReference(entry), path, caseName: isPackPath(entry.path) ? entry.case : null, sha256: entry.sha256 });
  }
  return granted(entries);
}

/** Every document the promotion branch is still holding as a candidate. */
export function scanCandidates(input: LocatorInput): LifecycleResult<readonly ScenarioDirectoryEntry[]> {
  if (!existsSync(input.candidatesRoot)) return granted([]);
  const files: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && documentKindOf(absolute) !== null) files.push(absolute);
    }
  };
  try {
    visit(input.candidatesRoot);
  } catch (error) {
    return refused(refusal("candidate-invalid", `the candidates at ${input.candidatesRoot} cannot be read: ${messageOf(error)}`, input.candidatesRoot));
  }
  const entries: ScenarioDirectoryEntry[] = [];
  for (const file of files.sort()) entries.push(...entriesOfDocument(file));
  return granted(entries);
}

/** A reference lookup over an already-computed directory scan. */
export function createLocator(entries: readonly ScenarioDirectoryEntry[]): ScenarioLocator {
  const byReference = new Map<string, TeethTarget>();
  for (const entry of entries) {
    if (byReference.has(entry.reference)) continue;
    byReference.set(entry.reference, { reference: entry.reference, path: entry.path, caseName: entry.caseName });
  }
  return (reference: string) => byReference.get(reference) ?? null;
}
