import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The scenario land closes at three directories (pi-workflow-simulator#66 item D0).
 *
 * After the #68 cutover `scenarios/` is the *scenario corpus*, nothing else: drafts on
 * their way in, candidates waiting for review, and the published catalog. Two things
 * used to live there and do not any more, and each one had a way of hiding a claim:
 *
 * - `scenarios/e2e/**`, the TypeScript fixture tree the e2e suites import. It was never
 *   a scenario anyone could run (the loader is gone) but it sat in the corpus
 *   directory, so "scenarios/ holds only catalogs" was false. It now lives in
 *   `test/scenarios/**`, where the suites that own it live;
 * - `scenarios/tsconfig.json`, a second type-check configuration for that tree. With
 *   the fixtures under `test/`, the root tsconfig checks them, so the extra config was
 *   deleted rather than moved - an unused config is a claim that something is not
 *   type-checked.
 *
 * The guards below are the point of the move: the directory set is closed, no module
 * is a scenario definition, and the one kind of JavaScript allowed to stay (a catalog
 * target the pipeline loads by path) is pinned by the carrier that publishes it.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCENARIOS = join(ROOT, "scenarios");

/** The only three directories `scenarios/` may contain, in lifecycle order. */
const TOP_LEVEL = ["catalog"] as const;

/** Directories that must state what they are and that they never ship. */
const DOCUMENTED_LOCAL_DIRS = ["candidates", "drafts"] as const;

function walk(directory: string): string[] {
  const found: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else found.push(path);
    }
  };
  visit(directory);
  return found;
}

function repoPath(absolute: string): string {
  return absolute
    .slice(ROOT.length + 1)
    .split("\\")
    .join("/");
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

test("scenarios/ holds exactly the published catalog directory in the public tree", () => {
  const entries = readdirSync(SCENARIOS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(
    [...entries],
    [...TOP_LEVEL],
    "the public tree ships only the published catalog under scenarios/",
  );
  for (const directory of TOP_LEVEL) {
    assert.equal(
      existsSync(join(SCENARIOS, directory)),
      true,
      `scenarios/${directory} must exist (a directory, not a promise)`,
    );
  }
  // The deleted pair is named, so a well-meaning restore fails here instead of quietly
  // re-widening the corpus.
  for (const retired of ["e2e", "tsconfig.json", "shared", "r9", "r10-aether536"]) {
    assert.equal(
      entries.includes(retired),
      false,
      `scenarios/${retired} was retired by pi-workflow-simulator#66/#68`,
    );
  }
});

test("the public scenarios/ README states what does not travel with the public tree", () => {
  const readme = join(SCENARIOS, "README.md");
  assert.equal(
    existsSync(readme),
    true,
    "scenarios/README.md must state the public layout and what does not travel with it",
  );
  const text = readFileSync(readme, "utf8");
  assert.match(
    text,
    /not part of the public tree|不随公开树走/u,
    `${readme} must state that drafts and candidates do not travel with the public tree`,
  );
  for (const directory of DOCUMENTED_LOCAL_DIRS) {
    assert.match(
      text,
      new RegExp(`scenarios/${directory}`, "u"),
      `${readme} must name the local-only directory scenarios/${directory}`,
    );
  }
  // The manifest is the single source of truth for packaging, so the claim is checked
  // against it rather than trusted: `files` must not reach drafts/candidates.
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    files?: string[];
  };
  const files = manifest.files ?? [];
  for (const forbidden of [
    "scenarios",
    "scenarios/drafts",
    "scenarios/candidates",
    "scenarios/candidates/",
  ]) {
    assert.equal(
      files.includes(forbidden),
      false,
      `package.json files must not ship ${forbidden}: ${files.join(", ")}`,
    );
  }
});

test("scenarios/** contains no module scenario definition, only digest-pinned catalog targets", () => {
  const modules = walk(SCENARIOS)
    .map(repoPath)
    .filter((path) => /\.(?:ts|mts|cts|js|mjs|cjs)$/u.test(path));
  const shapes = new Set(
    modules.map((path) =>
      path.replace(/^scenarios\/catalog\/[^/]+\/targets\/[^/]+$/u, "<catalog-target>"),
    ),
  );
  assert.deepEqual(
    [...shapes].sort(),
    ["<catalog-target>"],
    `the only JavaScript under scenarios/ is a published target: ${modules.join(", ")}`,
  );
  assert.ok(
    modules.length > 0,
    "the census is not vacuous: the published catalog really does carry targets",
  );
  // Every target is pinned by the carrier that publishes it: some document under the
  // same family names the package-relative path *and* the digest of these bytes. A
  // target without a carrier would be an orphan the simulator could never run.
  const documents = walk(SCENARIOS)
    .map(repoPath)
    .filter((path) => path.endsWith(".scenario.json") || path.endsWith(".pack.json"))
    .map((path) => ({
      path,
      parsed: JSON.parse(readFileSync(join(ROOT, path), "utf8")) as unknown,
    }));
  // `path` + `sha256` appear as a pair in the target of every carrier case; a document
  // may carry several (a pack has one per case), so the pins are collected as pairs.
  const pins: { readonly path: string; readonly sha256: string; readonly document: string }[] = [];
  const collect = (value: unknown, document: string): void => {
    if (Array.isArray(value)) {
      for (const item of value) collect(item, document);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    const record = value as Record<string, unknown>;
    if (typeof record.path === "string" && typeof record.sha256 === "string") {
      pins.push({ path: record.path, sha256: record.sha256, document });
    }
    for (const item of Object.values(record)) collect(item, document);
  };
  for (const document of documents) collect(document.parsed, document.path);
  for (const target of modules) {
    const family = `${target.split("/").slice(0, 2).join("/")}/`;
    const declared = pins.filter((pin) => pin.path === target && pin.document.startsWith(family));
    assert.ok(declared.length > 0, `${target} is published but no carrier documents pins it`);
    const digest = sha256(join(ROOT, target));
    assert.equal(
      declared.some((pin) => pin.sha256 === digest),
      true,
      `${target} is pinned by a carrier, but the declared digest is not the digest of these bytes`,
    );
  }
});
