/**
 * R9-R13 carrier census and document reconciliation (lane C3
 * pi-workflow-simulator#67; TypeScript-free since C5, pi-workflow-simulator#68 item 5).
 *
 * The migration claim used to be "each of the 25 TypeScript legs became a published
 * catalog case whose assertions are the same assertions, and no committed file of the
 * five carrier directories was dropped". With the TypeScript legs deleted, the first
 * half of that sentence has no left-hand side to compare against - and the honest
 * move is to say so instead of keeping a census over a directory that no longer
 * exists. What is still measured here, against published bytes:
 *
 * 1. **expectation coverage** - the 27 legs are 27 (document, case) selections over 14
 *    carrier documents, each of which the product's own compiler accepts;
 * 2. **two-way reconciliation** - the expectation list and the documents that really
 *    ship in the two families are the same set. A carrier nobody claims is as visible
 *    as a row naming a document that is not there, and the positive control below
 *    proves both directions bite;
 * 3. **one digest per carrier** - the digest the carrier pins is the digest of the
 *    bytes on disk, and one target path never carries two digests;
 * 4. **teeth** - every carrier publishes a control that names a check the case really
 *    declares and a receipt that really ships.
 *
 * The retired assertions are listed, with what replaced them, in
 * `docs/evidence/C/structural-guards-c5.md`. The behavioural replacement for the old
 * four-axis differential is `test/scenario/catalog-corpus-replay.test.ts`: every
 * published case (these 27 included) re-runs and must land on its own declared
 * verdict and failure set.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { compileScenarioCase } from "../../src/scenario/compile/index.ts";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import {
  CARRIERS,
  FAMILIES,
  LEG_ROWS,
  ROOT,
  SCENARIO_ROOT,
  carrierTarget,
  catalogCarrierDocuments,
  expectedDocuments,
  jsonChecks,
  packagePath,
  reconcile,
  teethControlOf,
} from "./r9-r13-pack.ts";

test("the expectation list is 27 legs over 14 carrier documents, and the compiler accepts every case", () => {
  assert.equal(LEG_ROWS.length, 27, "27 runnable legs");
  assert.equal(CARRIERS.length, 14, "14 carriers");
  assert.equal(expectedDocuments().length, 14, "14 distinct carrier documents");
  for (const row of LEG_ROWS) {
    const compiled = compileScenarioCase({ path: join(ROOT, row.document), ...(row.caseName === null ? {} : { case: row.caseName }) });
    assert.equal(compiled.status, "compiled", row.carrier + "/" + String(row.caseName) + " does not compile: " + JSON.stringify(compiled).slice(0, 300));
  }
});

test("the expectation list and the published documents are the same set, both ways", () => {
  const result = reconcile(expectedDocuments(), catalogCarrierDocuments());
  assert.deepEqual(result.missing, [], "a published carrier document nobody claims");
  assert.deepEqual(result.orphans, [], "an expectation row naming a document that is not published");
  assert.equal(catalogCarrierDocuments().length, 14, "the two families publish fourteen carriers");
});

test("positive control: the reconciliation reports a dropped document and an invented one", () => {
  const published = catalogCarrierDocuments();
  const expected = expectedDocuments();
  assert.deepEqual(reconcile(expected, published), { missing: [], orphans: [] }, "the shipped list is consistent, or the control proves nothing");
  // Dropping a row leaves a published document nobody claims: the *unclaimed* side.
  const dropped = reconcile(expected.slice(1), published);
  assert.deepEqual(dropped.missing, [expected[0]], "dropping a row must name the document it no longer covers");
  assert.deepEqual(dropped.orphans, [], "dropping a row must not invent a published document");
  // Inventing a row names a document that does not ship: the *orphan* side.
  const invented = reconcile([...expected, "scenarios/catalog/round-loop-gating/invented.scenario.json"], published);
  assert.deepEqual(invented.orphans, ["scenarios/catalog/round-loop-gating/invented.scenario.json"], "an invented row must be reported");
  assert.deepEqual(invented.missing, [], "an invented row must not hide the real documents");
});

test("no TypeScript scenario survives in the two carrier families", () => {
  // The reconciliation above compares documents; this pins the other half of the
  // retirement: the directories the table used to mirror are gone, and nothing
  // reintroduced a `.ts` scenario inside a catalog family.
  const strays = catalogCarrierDocuments().filter((path) => path.endsWith(".ts"));
  assert.deepEqual(strays, []);
  for (const family of FAMILIES) {
    const directory = join(SCENARIO_ROOT, "catalog", family);
    const typescript: string[] = [];
    const visit = (current: string): void => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const path = join(current, entry.name);
        if (entry.isDirectory()) {
          if (!path.endsWith("/witnesses") && !path.endsWith("/teeth") && !path.endsWith("/targets")) visit(path);
        } else if (entry.name.endsWith(".ts")) {
          typescript.push(path);
        }
      }
    };
    visit(directory);
    assert.deepEqual(typescript, [], family + ": a catalog family must not carry a TypeScript scenario");
    assert.ok(readdirSync(directory).length > 0, family + ": the family directory must exist");
  }
});

test("the carrier and the bytes on disk pin one digest, and one target path never carries two", () => {
  const seen = new Map<string, string>();
  for (const row of LEG_ROWS) {
    const target = carrierTarget(row);
    assert.equal(sha256Bytes(readFileSync(packagePath(target.path))), target.sha256, row.carrier + ": the pinned target digest is not the bytes on disk");
    assert.equal(
      target.path.startsWith("scenarios/catalog/" + (row.document.split("/")[2] as string) + "/"),
      true,
      row.carrier + ": the target must be an asset of its own family",
    );
    const previous = seen.get(target.path);
    if (previous !== undefined) assert.equal(previous, target.sha256, "one target path must not carry two digests");
    seen.set(target.path, target.sha256);
  }
  assert.equal(new Set([...seen.values()]).size, 2, "the two families replay exactly two target byte-sets");
});

test("every carrier publishes a rerunnable teeth control with a named failure", () => {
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
