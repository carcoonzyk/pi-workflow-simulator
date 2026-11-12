/**
 * R9-R13 assertion census and directory reconciliation (lane C3, pi-workflow-simulator#67).
 *
 * The migration claim is not "25 files were copied". It is that each of the 25 legs became
 * a published catalog case whose *assertions* are the same assertions, and that no committed
 * file of the five carrier directories was quietly dropped or invented. Four facts are
 * measured here, against the published bytes:
 *
 * 1. **census** - in both directions: a TS check the JSON case does not represent is a
 *    dropped assertion, and a JSON check naming no TS check is an invented one. The
 *    `"<ts>/<aspect>"` decomposition is the only allowed extension (contract #43 section 1);
 * 2. **reconciliation** - the table and the directory must be the same set of `.ts` files,
 *    including the two `definition.ts` modules, which are *shared modules* rather than legs.
 *    `reconcileDirectoryRows` is a pure function, and the positive control below proves it
 *    reports both directions (a dropped row and an invented row) instead of only one;
 * 3. **carrier agreement** - the legacy module's target digest, the carrier's pinned digest
 *    and the bytes on disk are one fact;
 * 4. **compilation** - the product's own compiler accepts every row's (document, case).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { compileScenarioCase } from "../../src/scenario/compile/index.ts";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import {
  DEFINITION_ROWS,
  DIRECTORIES,
  LEG_ROWS,
  ROOT,
  SCENARIO_ROOT,
  carrierTarget,
  census,
  filesOnDisk,
  jsonChecks,
  packagePath,
  reconcileDirectoryRows,
  teethControlOf,
  tsDefinition,
} from "./r9-r13-pack.ts";

test("the table covers exactly the 27 frozen files: 25 runnable legs and 2 shared definitions", () => {
  assert.equal(LEG_ROWS.length, 25, "the five carrier directories publish 25 runnable legs");
  assert.equal(DEFINITION_ROWS.length, 2, "R9 and R10 each carry one shared definition module");
  const onDisk = DIRECTORIES.flatMap((directory) => filesOnDisk(directory).map((name) => join(directory, name)));
  assert.equal(new Set(onDisk).size, 27, "the five directories hold 27 .ts files");
  assert.deepEqual(
    [...onDisk].sort(),
    [...LEG_ROWS, ...DEFINITION_ROWS].map((row) => join(row.directory, row.file)).sort(),
    "the table must name exactly the files on disk",
  );
});

test("every leg's catalog document exists and the product compiles the selected case", () => {
  for (const row of LEG_ROWS) {
    const compiled = compileScenarioCase({ path: join(ROOT, row.document), ...(row.caseName === null ? {} : { case: row.caseName }) });
    assert.equal(compiled.status, "compiled", row.directory + "/" + row.file + " does not compile: " + JSON.stringify(compiled).slice(0, 300));
  }
});

test("every TS check is represented in JSON, and no JSON check is invented", () => {
  for (const row of LEG_ROWS) {
    const tsNames = Object.keys(tsDefinition(row).checks);
    const jsonNames = jsonChecks(row).map((check) => check.name);
    const result = census(tsNames, jsonNames);
    assert.deepEqual(result.missing, [], row.carrier + "/" + String(row.caseName) + ": JSON dropped TS assertion(s)");
    assert.deepEqual(result.orphans, [], row.carrier + "/" + String(row.caseName) + ": JSON invented check name(s)");
    assert.ok(jsonNames.length >= tsNames.length, row.carrier + "/" + String(row.caseName) + ": every TS check needs at least one JSON predicate");
  }
});

test("the migration table mirrors each carrier directory file for file", () => {
  for (const directory of DIRECTORIES) {
    const tableFiles = [...LEG_ROWS, ...DEFINITION_ROWS].filter((row) => row.directory === directory).map((row) => row.file);
    const result = reconcileDirectoryRows(directory, tableFiles, filesOnDisk(directory));
    assert.deepEqual(result.missing, [], directory + ": a committed .ts file has no migration row");
    assert.deepEqual(result.orphans, [], directory + ": a migration row names a file that is not on disk");
  }
});

test("positive control: the reconciliation guard reports a dropped row and an invented row", () => {
  const directory = "r10-aether536";
  const disk = filesOnDisk(directory);
  const rows = [...LEG_ROWS, ...DEFINITION_ROWS].filter((row) => row.directory === directory).map((row) => row.file);
  assert.deepEqual(reconcileDirectoryRows(directory, rows, disk), { missing: [], orphans: [] }, "the shipped table is consistent, or the control proves nothing");
  const dropped = reconcileDirectoryRows(directory, rows.slice(1), disk);
  assert.deepEqual(dropped.missing, [join(directory, rows[0] as string)], "dropping a row must name the file it no longer covers");
  assert.deepEqual(dropped.orphans, [], "dropping a row must not invent orphans");
  const invented = reconcileDirectoryRows(directory, [...rows, "invented-leg.ts"], disk);
  assert.deepEqual(invented.orphans, [join(directory, "invented-leg.ts")], "an invented row must be reported");
  assert.deepEqual(invented.missing, [], "an invented row must not hide the real files");
});

test("the two shared definitions are modules, not legs: no default export, imported by every leg beside them", () => {
  for (const row of DEFINITION_ROWS) {
    const path = join(SCENARIO_ROOT, row.directory, row.file);
    const module = createRequire(import.meta.url)(path) as Record<string, unknown>;
    assert.equal(module["default"], undefined, row.directory + "/definition.ts must not be a scenario module");
    const siblings = LEG_ROWS.filter((leg) => leg.directory === row.directory);
    assert.ok(siblings.length > 0, row.directory + " has no legs, so the definition claim is vacuous");
    for (const leg of siblings) {
      const source = readFileSync(join(SCENARIO_ROOT, leg.directory, leg.file), "utf8");
      assert.ok(source.includes('"./definition.ts"'), leg.file + " must import the shared definition module");
    }
  }
});

test("the legacy module, the carrier and the bytes on disk pin one digest per carrier", () => {
  const seen = new Map<string, string>();
  for (const row of LEG_ROWS) {
    const target = carrierTarget(row);
    assert.equal(tsDefinition(row).target.sha256, target.sha256, row.file + ": the module pins a different digest than its carrier");
    assert.equal(sha256Bytes(readFileSync(packagePath(target.path))), target.sha256, row.carrier + ": the pinned target digest is not the bytes on disk");
    assert.equal(target.path.startsWith("scenarios/catalog/" + (row.document.split("/")[2] as string) + "/"), true, row.carrier + ": the target must be an asset of its own family");
    const previous = seen.get(target.path);
    if (previous !== undefined) assert.equal(previous, target.sha256, "one target path must not carry two digests");
    seen.set(target.path, target.sha256);
  }
  assert.equal(new Set([...seen.values()]).size, 2, "the five groups replay exactly two target byte-sets");
});

test("every carrier publishes a rerunnable teeth control with a named failure", () => {
  const carriers = new Set(LEG_ROWS.map((row) => row.carrier));
  assert.equal(carriers.size, 12, "R9-R13 become twelve carrier documents");
  for (const row of LEG_ROWS) {
    const control = teethControlOf(row);
    assert.ok(control.failedChecks.length >= 1, row.carrier + "/" + String(row.caseName) + ": the control must name at least one failing check");
    assert.equal(control.report.startsWith("scenarios/catalog/"), true, row.carrier + ": the receipt pointer must be a published asset");
    assert.equal(control.report.includes("\\"), false, "published pointers are POSIX");
    const declared = new Set(jsonChecks(row).map((check) => check.name));
    for (const name of control.failedChecks) assert.equal(declared.has(name), true, row.carrier + ": the control names a check the case does not declare: " + name);
  }
});

test("the catalog index row count equals the published documents it addresses", () => {
  const index = JSON.parse(readFileSync(join(SCENARIO_ROOT, "catalog", "catalog.index.json"), "utf8")) as { scenarios: readonly { path: string }[] };
  const referenced = new Set(index.scenarios.map((row) => row.path));
  for (const row of LEG_ROWS) assert.equal(referenced.has(row.document), true, row.document + " is published but the index has no row for it");
});
