import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as predicates from "../../src/checks/predicates.ts";
import {
  backwardFindings,
  forwardFindings,
  scanConsumers,
  type CensusScan,
  type ConsumerSite,
} from "./predicates-census-scan.ts";

/**
 * Consumer census for the shared pure predicates (lane B5,
 * pi-workflow-simulator#22 item 3; WCN D2/D3).
 *
 * The predicate module is a new single fact source, so "which files consume which
 * predicate" has to be data that a gate reconciles in both directions:
 *
 * - forward: a file the scan finds consuming the module must be registered here,
 *   and a registered name the file no longer takes is stale;
 * - backward: a registered row must still carry a real import edge *and* use the
 *   name in code (or re-export it), so deleting the call cannot be papered over
 *   with a comment;
 * - total: every exported predicate must have a scenario consumer (the
 *   independent fixtures in `test/checks/predicates.test.ts` are the other axis).
 *
 * Review P1-1: the first version hard-coded the two scenario directories and the
 * literal "../../src/checks/predicates.ts", so `scenarios/r5/nested/consumer.ts`
 * and any future `scenarios/r7/...` escaped the census. The scan now walks the
 * whole authored tree, resolves specifiers to real paths and follows barrels; the
 * negative controls below keep every one of those mechanisms proved red-on-escape.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PREDICATES = "src/checks/predicates.ts";
const TMP_BASE = "/mnt/tmp";
const EXPORTED = Object.keys(predicates).sort();
const LOADED = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);

/**
 * Non-literal import expressions allowed by exact source text, not by filename.
 * A second, changed or missing expression in any of these files is a finding.
 */
const COMPUTED_IMPORT_SITES: Readonly<Record<string, readonly string[]>> = {
  "test/agents/upstream-alias-oracle.ts": ["pathToFileURL(file).href"],
  // These two package-entry guards load a computed URL; the absent-dist negative
  // adds a cache-defeating query to guarantee it cannot hit a previous import.
  "test/extension/package-entry.test.ts": ['builtEntry.href + "?missing-build"'],
  // The immutable guard loads the built entry in assertions ① and ④.
  "test/toolkit-guard.test.ts": ["entryUrl.href", "entryUrl.href"],
};

/** Exact expression census: a filename alone must never whitelist another import. */
function computedImportFindings(scan: CensusScan): string[] {
  const problems: string[] = [];
  for (const file of Object.keys(COMPUTED_IMPORT_SITES)) {
    if (!scan.files.includes(file)) problems.push(`${file}: registered computed-import file is absent`);
  }
  for (const fact of scan.facts) {
    if (!fact.file.startsWith("scenarios/") && !fact.file.startsWith("test/")) continue;
    const expected = COMPUTED_IMPORT_SITES[fact.file] ?? [];
    if (JSON.stringify(fact.computedSpecifiers) !== JSON.stringify(expected)) {
      problems.push(`${fact.file}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(fact.computedSpecifiers)}`);
    }
  }
  return problems;
}

/** The census. One row per (predicate, consumer file); `*` is the whole module. */
const CONSUMERS: readonly ConsumerSite[] = [
  // R5 and R6 used to be the only TypeScript consumers of this module. They are
  // migrated carriers now (pi-workflow-simulator#63), so their rows are gone with
  // them: the census must describe the tree that exists, not the one that did.

  // B6 end-to-end legs (pi-workflow-simulator#23): the outcome and table legs read
  // one actual launch by key through the shared predicate instead of a local find.
  { predicate: "launch", file: "test/scenarios/errors/definition.ts" },
  { predicate: "launch", file: "test/scenarios/outcomes/definition.ts" },

  // The registry reads the module namespace (`Object.keys`) to prove the export
  // list, and the fixture table imports every predicate by name plus the namespace.
  { predicate: "*", file: "test/checks/predicates-census.test.ts" },
  { predicate: "*", file: "test/checks/predicates.test.ts" },
  { predicate: "before", file: "test/checks/predicates.test.ts" },
  { predicate: "calls", file: "test/checks/predicates.test.ts" },
  { predicate: "launch", file: "test/checks/predicates.test.ts" },
  { predicate: "overlaps", file: "test/checks/predicates.test.ts" },
  { predicate: "pending", file: "test/checks/predicates.test.ts" },
  { predicate: "sameCwd", file: "test/checks/predicates.test.ts" },
  { predicate: "sharedWrites", file: "test/checks/predicates.test.ts" },
  { predicate: "taskText", file: "test/checks/predicates.test.ts" },


];

let cached: CensusScan | undefined;
/** The real repository scan; shared by the five reconciliation tests. */
function realScan(): CensusScan {
  cached ??= scanConsumers({ root: ROOT, predicates: PREDICATES, exported: EXPORTED });
  return cached;
}

const posix = (path: string): string => path.split("\\").join("/");

/** Independent walk of one directory: the domain this census claims to cover. */
function authoredUnder(directory: string): string[] {
  return readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && !entry.name.endsWith(".d.ts"))
    .filter((entry) => LOADED.has(extname(entry.name).toLowerCase()))
    .map((entry) => posix(relative(ROOT, join(entry.parentPath, entry.name))))
    .sort();
}

const consumersOf = (scan: CensusScan, file: string): readonly string[] =>
  scan.consumers.find((consumer) => consumer.file === file)?.predicates ?? [];

const PREDICATE_SOURCE = readFileSync(join(ROOT, PREDICATES), "utf8");

/** Scans a throwaway tree (under /mnt/tmp, never /tmp) holding a copy of the module. */
function withFixture<T>(files: Readonly<Record<string, string>>, run: (scan: CensusScan) => T): T {
  const root = mkdtempSync(join(TMP_BASE, "pws-census-"));
  try {
    for (const [file, content] of Object.entries({ [PREDICATES]: PREDICATE_SOURCE, ...files })) {
      const absolute = join(root, file);
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, content);
    }
    return run(scanConsumers({ root, predicates: PREDICATES, exported: EXPORTED }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the census domain is the production scenario domain, and it is not empty", () => {
  const scan = realScan();
  assert.deepEqual(scan.parseFailures, [], "every authored file in the domain must parse; an unparsed file is an unaudited one");
  assert.deepEqual(
    scan.files.filter((file) => file.startsWith("scenarios/")),
    authoredUnder("scenarios"),
    "the scanned scenario domain must be every authored file under scenarios/, at any depth",
  );
  assert.deepEqual(
    scan.files.filter((file) => file.startsWith("test/")),
    authoredUnder("test"),
    "the scanned test domain must be every authored file under test/, at any depth",
  );
  assert.deepEqual(
    scan.consumers.map((consumer) => consumer.file).filter((file) => !file.startsWith("scenarios/") && !file.startsWith("test/")),
    [],
    "the shared predicates stay a scenario/checks concern: no src/ or bin/ consumer may hide outside the declared domain",
  );
  assert.deepEqual(
    computedImportFindings(scan),
    [],
    "only the exact registered expression may be computed; extra, replaced or deleted imports are findings",
  );
  assert.deepEqual(scan.facts.flatMap((fact) => fact.unresolved.map((specifier) => `${fact.file}: ${specifier}`)), [], "a relative specifier that does not resolve is a finding, not a skip");
  assert.ok(scan.files.filter((file) => file.startsWith("scenarios/")).length >= 8, "the domain must include the leg modules too");
  assert.ok(CONSUMERS.length >= EXPORTED.length, "a census with fewer rows than predicates would pass vacuously");
});

test("computed import registration is an exact expression census, not a filename exemption", () => {
  const file = "test/extension/package-entry.test.ts";
  withFixture({}, (scan) => {
    const missing = computedImportFindings(scan).filter((problem) => problem.startsWith(file + ":"));
    assert.deepEqual(missing, [file + ": registered computed-import file is absent"]);
  });
  const valid = 'const builtEntry = new URL("../dist/index.js", import.meta.url);\nawait import(builtEntry.href + "?missing-build");\n';
  const cases = [
    { name: "one exact computed import", source: valid, count: 0 },
    { name: "an extra computed import in an allowed file", source: valid + 'await import(p);\n', count: 1 },
    { name: "a replaced expression in an allowed file", source: valid.replace('builtEntry.href + "?missing-build"', "other"), count: 1 },
    { name: "a deleted computed import", source: "", count: 1 },
  ];
  for (const item of cases) {
    // Keep every unrelated registered file present and valid: only the target
    // expression varies, so a green control cannot come from deleting a guard.
    const otherValidFiles = Object.fromEntries(
      Object.entries(COMPUTED_IMPORT_SITES)
        .filter(([name]) => name !== file)
        .map(([name, expressions]) => [name, expressions.map((expression) => `void import(${expression});`).join("\n") + "\n"]),
    );
    withFixture({ ...otherValidFiles, [file]: item.source }, (scan) => {
      const problems = computedImportFindings(scan);
      assert.equal(problems.length, item.count, item.name + ": " + JSON.stringify(problems));
      if (item.count > 0) assert.match(problems[0] ?? "", new RegExp("^" + file.replaceAll(".", "\\.") + ": expected"));
    });
  }
});

test("forward: every predicate a production file imports is registered", () => {
  assert.deepEqual(forwardFindings(CONSUMERS, realScan()), [], "an unregistered consumer means the census is stale");
});

test("backward: every registered site really imports and uses the predicate", () => {
  assert.deepEqual(backwardFindings(CONSUMERS, realScan()), [], "a registered name that is only imported, or only mentioned, is not a consumer");
});

/**
 * Predicates that lost their last scenario consumer when R1-R8 became JSON carriers
 * (pi-workflow-simulator#63).
 *
 * They are still exported by `src/checks/predicates.ts`, which the remaining
 * TypeScript scenarios (`test/scenarios/**`) and the legacy harness use; retiring the
 * module itself is the hard-switch ticket's call, not this one's. Naming them here
 * keeps the "an unused predicate is a rule bank in waiting" rule alive instead of
 * deleting it: the list is enumerated, each entry names its owner, and the reverse
 * guard below fails the moment one of them gains a scenario consumer again (which
 * would mean the retirement note is stale).
 */
const RETIRED_PREDICATES: readonly string[] = ["before", "calls", "overlaps", "pending", "sameCwd", "sharedWrites", "taskText"];

/**
 * Where authored scenarios live. pi-workflow-simulator#66 moved the end-to-end
 * fixture tree from `scenarios/e2e/**` to `test/scenarios/**` (the corpus directory
 * now holds only drafts, candidates and the catalog), so "a scenario consumes this
 * predicate" is spelled with one named domain instead of the literal `scenarios/`.
 */
const SCENARIO_DOMAIN = "test/scenarios/";

test("total: every exported predicate has a production consumer, or is a named retirement", () => {
  const consumed = [...new Set(CONSUMERS.filter((row) => row.file.startsWith(SCENARIO_DOMAIN)).map((row) => row.predicate))].sort();
  const live = EXPORTED.filter((name) => !RETIRED_PREDICATES.includes(name));
  assert.deepEqual(consumed, live, "every shared predicate must be used by a scenario; an unused one is a rule bank in waiting");
  for (const retired of RETIRED_PREDICATES) {
    assert.equal(
      CONSUMERS.some((row) => row.predicate === retired && row.file.startsWith(SCENARIO_DOMAIN)),
      false,
      retired + " is declared retired but a scenario consumes it again: remove it from RETIRED_PREDICATES",
    );
    assert.equal(EXPORTED.includes(retired), true, retired + " is declared retired but is not exported any more");
  }
});

test("the census file itself lives outside the production domain and is registered", () => {
  const relativePath = posix(relative(ROOT, fileURLToPath(import.meta.url)));
  assert.equal(relativePath, "test/checks/predicates-census.test.ts");
  assert.deepEqual(consumersOf(realScan(), relativePath), ["*"], "the registry reads the module namespace, and that is a consumer row like any other");
  assert.ok(!relativePath.startsWith("scenarios/"), "the registry is test furniture, not production");
});

test("negative control: a consumer inside the domain at a different depth is counted and red", () => {
  withFixture(
    {
      "scenarios/r5/nested/consumer.ts": 'import { launch } from "../../../src/checks/predicates.ts";\nexport const consume = () => launch;\n',
    },
    (scan) => {
      const file = "scenarios/r5/nested/consumer.ts";
      assert.deepEqual(consumersOf(scan, file), ["launch"], "the depth of a relative specifier must not change whether the import is seen");
      const findings = forwardFindings([], scan);
      assert.ok(findings.some((finding) => finding.includes(file)), `an unregistered nested consumer must be a finding, saw ${JSON.stringify(findings)}`);
      const registered = [{ predicate: "launch", file }];
      assert.deepEqual(forwardFindings(registered, scan), [], "the same row, once registered, reconciles");
      assert.deepEqual(backwardFindings(registered, scan), [], "and the call is real, so backward agrees");
    },
  );
});

test("negative control: a consumer behind a re-export barrel is followed", () => {
  withFixture(
    {
      "scenarios/shared/barrel.ts": 'export { overlaps, sameCwd as sameWorkingDirectory } from "../../src/checks/predicates.ts";\n',
      "scenarios/shared/star.ts": 'export * from "../../src/checks/predicates.ts";\n',
      "scenarios/r7/definition.ts":
        'import { overlaps, sameWorkingDirectory as sameCwd } from "../shared/barrel.ts";\n' +
        'import { sharedWrites } from "../shared/star.ts";\n' +
        "export const check = () => overlaps && sameCwd && sharedWrites;\n",
    },
    (scan) => {
      assert.deepEqual(consumersOf(scan, "scenarios/shared/barrel.ts"), ["overlaps", "sameCwd"], "the barrel re-exports two predicates by name");
      assert.deepEqual(consumersOf(scan, "scenarios/shared/star.ts"), EXPORTED, "an export-star barrel re-exports every predicate");
      assert.deepEqual(
        consumersOf(scan, "scenarios/r7/definition.ts"),
        ["overlaps", "sameCwd", "sharedWrites"],
        "a consumer in the next scenario directory is resolved through the barrel, including the renamed export",
      );
      const findings = forwardFindings([], scan);
      assert.ok(findings.some((finding) => finding.includes("scenarios/r7/definition.ts")), `a barrel-mediated consumer is still a consumer, saw ${JSON.stringify(findings)}`);
      const registered = [
        { predicate: "overlaps", file: "scenarios/shared/barrel.ts" },
        { predicate: "sameCwd", file: "scenarios/shared/barrel.ts" },
        ...EXPORTED.map((predicate) => ({ predicate, file: "scenarios/shared/star.ts" })),
        { predicate: "overlaps", file: "scenarios/r7/definition.ts" },
        { predicate: "sameCwd", file: "scenarios/r7/definition.ts" },
        { predicate: "sharedWrites", file: "scenarios/r7/definition.ts" },
      ];
      assert.deepEqual(forwardFindings(registered, scan), [], "the whole chain is registrable");
      assert.deepEqual(backwardFindings(registered, scan), [], "and every row is backed by a real edge, use or re-export");
    },
  );
});

test("negative control: a namespace re-export is followed to the member use", () => {
  withFixture(
    {
      "scenarios/shared/ns.ts": 'export * as checks from "../../src/checks/predicates.ts";\n',
      "scenarios/r7/ns-consumer.ts": 'import { checks } from "../shared/ns.ts";\nexport const verify = () => checks.overlaps;\n',
    },
    (scan) => {
      assert.deepEqual(consumersOf(scan, "scenarios/r7/ns-consumer.ts"), ["*"], "the namespace is the module, so the row is the whole-module row");
      const registered = [
        { predicate: "*", file: "scenarios/shared/ns.ts" },
        { predicate: "*", file: "scenarios/r7/ns-consumer.ts" },
      ];
      assert.deepEqual(forwardFindings(registered, scan), []);
      assert.deepEqual(backwardFindings(registered, scan), []);
      const dropped = [{ predicate: "*", file: "scenarios/shared/ns.ts" }];
      assert.ok(
        forwardFindings(dropped, scan).some((finding) => finding.includes("scenarios/r7/ns-consumer.ts")),
        "the namespace consumer cannot be dropped from the registry silently",
      );
    },
  );
});

test("negative control: prose is not a consumer and a comment cannot stand in for the call", () => {
  withFixture(
    {
      "scenarios/r7/prose.ts": '// import { launch } from "../../src/checks/predicates.ts";\nexport const note = "launch( and sameCwd(";\n',
      "scenarios/r7/commented.ts": 'import { sameCwd } from "../../src/checks/predicates.ts";\n// sameCwd(left, right)\nexport const unused = 1;\n',
    },
    (scan) => {
      assert.deepEqual(consumersOf(scan, "scenarios/r7/prose.ts"), [], "a comment or a string that mentions an import is not an edge");
      assert.deepEqual(consumersOf(scan, "scenarios/r7/commented.ts"), ["sameCwd"], "the import is real, so the file is a consumer");
      const row = [{ predicate: "sameCwd", file: "scenarios/r7/commented.ts" }];
      assert.deepEqual(forwardFindings(row, scan), [], "the row matches the import");
      const findings = backwardFindings(row, scan);
      assert.ok(findings.some((finding) => finding.includes("never uses it in code")), `a comment mentioning the call must not satisfy backward, saw ${JSON.stringify(findings)}`);
      assert.ok(forwardFindings([{ predicate: "sameCwd", file: "scenarios/r7/prose.ts" }], scan).length > 0, "registering a file that never imports the module is a finding");
    },
  );
});
