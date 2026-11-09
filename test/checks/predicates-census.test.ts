import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as predicates from "../../src/checks/predicates.ts";

/**
 * Consumer census for the shared pure predicates (lane B5,
 * pi-workflow-simulator#22 item 3; WCN D2).
 *
 * The predicate module is a new single fact source, so "which scenarios consume
 * which predicate" has to be data, not prose. This file reconciles it in both
 * directions over the production domain (every `.ts` under `scenarios/r5` and
 * `scenarios/r6`):
 *
 * - forward: a name imported from the predicate module must be registered here;
 * - backward: a registered site must really import the predicate and mention it in
 *   the file body, so a deleted consumer cannot stay "covered" in the table;
 * - total: every exported predicate must have at least one production consumer
 *   (the independent fixtures live in `test/checks/predicates.test.ts` and are a
 *   separate axis).
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOMAIN = ["scenarios/r5", "scenarios/r6"] as const;

type PredicateName = keyof typeof predicates;

interface ConsumerSite {
  readonly predicate: PredicateName;
  /** Repository-relative POSIX path of the production module that consumes it. */
  readonly file: string;
}

/** The census. One row per (predicate, consumer file); the count is the gap check. */
const CONSUMERS: readonly ConsumerSite[] = [
  { predicate: "launch", file: "scenarios/r5/definition.ts" },
  { predicate: "calls", file: "scenarios/r5/definition.ts" },
  { predicate: "pending", file: "scenarios/r5/definition.ts" },
  { predicate: "before", file: "scenarios/r5/definition.ts" },
  { predicate: "taskText", file: "scenarios/r5/definition.ts" },
  { predicate: "launch", file: "scenarios/r6/definition.ts" },
  { predicate: "overlaps", file: "scenarios/r6/definition.ts" },
  { predicate: "sameCwd", file: "scenarios/r6/definition.ts" },
  { predicate: "sharedWrites", file: "scenarios/r6/definition.ts" },
];

function domainFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      found.push(...domainFiles(path));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".ts")) found.push(path);
  }
  return found.sort();
}

/** Names imported from the predicate module by one production file. */
function importedPredicates(file: string): string[] {
  const source = readFileSync(join(ROOT, file), "utf8");
  const pattern = /import\s*\{([^}]*)\}\s*from\s*"\.\.\/\.\.\/src\/checks\/predicates\.ts"/gu;
  const names: string[] = [];
  for (const match of source.matchAll(pattern)) {
    for (const raw of (match[1] ?? "").split(",")) {
      const name = raw.trim().replace(/^type\s+/u, "");
      if (name !== "") names.push(name);
    }
  }
  return names;
}

const productionFiles = DOMAIN.flatMap(domainFiles);
const importingFiles = productionFiles.filter((file) => importedPredicates(file).length > 0);

test("the census domain is the production scenario domain, and it is not empty", () => {
  assert.deepEqual(importingFiles, ["scenarios/r5/definition.ts", "scenarios/r6/definition.ts"], "the scanned domain must be exactly the production consumers");
  assert.ok(productionFiles.length >= 8, `the domain must include the leg modules too, saw ${productionFiles.length} files`);
  assert.ok(CONSUMERS.length >= 8, "a census with fewer rows than predicates would pass vacuously");
});

test("forward: every predicate a production file imports is registered", () => {
  for (const file of importingFiles) {
    const registered = CONSUMERS.filter((site) => site.file === file).map((site) => site.predicate).sort();
    assert.deepEqual(
      [...new Set(importedPredicates(file))].sort(),
      registered,
      `${file}: an unregistered predicate consumer means the census is stale (or the import is unused)`,
    );
  }
});

test("backward: every registered site really imports and uses the predicate", () => {
  for (const site of CONSUMERS) {
    const source = readFileSync(join(ROOT, site.file), "utf8");
    assert.ok(importedPredicates(site.file).includes(site.predicate), `${site.file} no longer imports ${site.predicate}`);
    const call = `${site.predicate}(`;
    const index = source.indexOf(call);
    assert.ok(index !== -1, `${site.file} imports ${site.predicate} but never calls it: the declaration is not a consumer`);
    const previous = index === 0 ? "" : source.slice(index - 1, index);
    assert.ok(!/[A-Za-z0-9_$]/.test(previous), `${site.file} only mentions ${site.predicate} as part of a longer identifier`);
  }
});

test("total: every exported predicate has a production consumer", () => {
  const exported = (Object.keys(predicates) as PredicateName[]).sort();
  const consumed = [...new Set(CONSUMERS.map((site) => site.predicate))].sort();
  assert.deepEqual(consumed, exported, "every shared predicate must be used by a scenario; an unused one is a rule bank in waiting");
});

test("the census file itself lives outside the production domain", () => {
  const relativePath = relative(ROOT, fileURLToPath(import.meta.url)).split("\\").join("/");
  assert.equal(relativePath, "test/checks/predicates-census.test.ts");
  assert.ok(!productionFiles.includes(relativePath));
});
