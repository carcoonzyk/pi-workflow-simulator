import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import {
  LEGS,
  carrierDocument,
  carrierTarget,
  caseOf,
  census,
  failedChecksOf,
  LEG_DIRECTORIES,
  makeRunRoot,
  ran,
  reconcileDirectory,
  runCase,
  runTsLeg,
  targetDigest,
  type MigrationLeg,
} from "./r14-r15-pack.ts";
import { carrierProvenance } from "./r14-r15-pack-provenance.ts";

/**
 * R14/R15 pack migration differential (lane C1, pi-workflow-simulator#64).
 *
 * The claim this file makes true is not "the JSON files are valid" - that is what
 * catalog:check and the compile tests already prove. It is that **each Carrier
 * Case reproduces its TS leg exactly**: same target binding, same dispatch table,
 * same call sequence with the same params, same execution outcome, same verdict,
 * same (empty) failure set.
 *
 * Two deliberate choices keep that comparison honest:
 *
 * - both sides run against the **same** target identity, the digest the catalog
 *   document pins, taken from the bytes on disk (contract #42 section 1). Twelve R14
 *   legs and all thirteen R15 legs were authored against a digest the live script has
 *   left behind; the authoring digest is machine-readable carrier metadata
 *   (`r14-r15-pack-provenance.ts`) and the historical R14 replay lives in
 *   `r14-r15-pack-authoring.test.ts`;
 * - the JSON check names encode the decomposition (either the TS check name or
 *   "<ts check>/<aspect>"), so "the same failure set" is computable without a
 *   second mapping table drifting away from the packs.
 */

/** The three-agent project root a run needs; each run gets its own. */
async function withRoot<T>(body: (root: { cwd: string; homeDir: string }) => Promise<T>): Promise<T> {
  const fixture = makeRunRoot();
  try {
    return await body(fixture);
  } finally {
    fixture.dispose();
  }
}

function paramsOf(calls: readonly { readonly params: Readonly<Record<string, unknown>> }[]): unknown {
  // Round-trip: the kernel and the projection may keep undefined keys that a JSON
  // case can never carry, and the comparison is about values, not holes.
  return JSON.parse(JSON.stringify(calls.map((call) => call.params)));
}

/** The 64-hex digests a document's own re-anchor note records, in the order written. */
function noteDigests(document: Record<string, unknown>): readonly string[] {
  const meta = document["meta"] as Record<string, unknown> | undefined;
  const source = (meta?.["source"] ?? document["source"]) as Record<string, unknown> | undefined;
  const note = source?.["note"];
  return typeof note === "string" ? [...note.matchAll(/\b([0-9a-f]{64})\b/gu)].map((match) => match[1] as string) : [];
}

test("every carrier pins the frozen catalog asset that holds the TS leg's bytes", () => {
  for (const leg of LEGS) {
    const target = carrierTarget(leg);
    const document = carrierDocument(leg);
    const provenance = carrierProvenance(leg);
    // W9/oracle ruling: the published target is a catalog asset, never a machine path.
    assert.equal(
      target.path.startsWith("scenarios/catalog/"),
      true,
      leg.caseName + " must reference a published catalog asset, saw " + target.path,
    );
    // 1. The pinned digest is the digest of the bytes on disk.
    assert.equal(target.sha256, targetDigest(target), leg.docPath + " pins a digest the bytes no longer have");
    // 2. The provenance metadata and the carrier agree about both digests.
    assert.equal(provenance.target.sha256, target.sha256, leg.caseName + ": the provenance metadata pins a different digest than the carrier");
    // 3. The document's own re-anchor note is a second, independent statement of the
    //    same facts: its first digest is the authoring-time digest the metadata
    //    records, its last is the live digest both the metadata and the bytes carry.
    //    Swapping the frozen bytes *and* target.sha256 together therefore still reds
    //    here, because the prose and the metadata would disagree.
    const digests = noteDigests(document);
    assert.equal(digests.length >= 2, true, leg.docPath + " must record the authoring-time and the pinned digest in its source note");
    assert.equal(digests[0], provenance.authoring.sha256, leg.caseName + ": the note's first digest must be the authoring-time digest the provenance metadata records");
    assert.equal(digests[digests.length - 1], target.sha256, leg.caseName + ": the note's last digest must be the digest the document pins");
  }
});

test("every catalog document carries the catalog profile evidence", () => {
  for (const leg of LEGS) {
    const document = carrierDocument(leg);
    const meta = document["meta"] as Record<string, unknown>;
    assert.equal(document["contractVersion"], 2);
    assert.equal(meta["family"], "workflow-verdict-routing");
    // Contract #43 section 1 puts the pack's source/reviewRef inside meta; a single
    // scenario keeps the contract #38 root fields. One reader, two spellings.
    const evidence = leg.isPack ? meta : document;
    const source = evidence["source"] as Record<string, unknown>;
    assert.equal(source?.["kind"], "incident");
    assert.ok(Array.isArray(source?.["issues"]) && (source["issues"] as unknown[]).length > 0, "a catalog carrier must name the incidents it reproduces");
    const review = evidence["reviewRef"] as Record<string, unknown>;
    assert.equal(typeof review?.["issue"], "string");
    assert.equal(typeof review?.["comment"], "number");
    if (leg.isPack) {
      for (const entry of document["cases"] as Record<string, unknown>[]) {
        const controls = ((entry["teeth"] as Record<string, unknown>)["controls"] as Record<string, unknown>[]) ?? [];
        assert.ok(controls.length > 0, "catalog pack case " + String(entry["name"]) + " declares no teeth control");
      }
    } else {
      const controls = ((document["teeth"] as Record<string, unknown>)["controls"] as Record<string, unknown>[]) ?? [];
      assert.ok(controls.length > 0, "the single scenario declares no teeth control");
    }
  }
});

test("the dispatch table and the results survive the migration byte for byte", () => {
  for (const leg of LEGS) {
    const document = carrierDocument(leg);
    const entry = caseOf(leg);
    assert.deepEqual(document["args"], JSON.parse(JSON.stringify(leg.definition.args)), leg.caseName + ": the shared args must be the TS leg's own args");
    assert.deepEqual(entry["results"], JSON.parse(JSON.stringify(leg.definition.results)), leg.caseName + ": the results table must be the TS leg's own table");
    assert.equal((entry["expect"] as Record<string, unknown>)["verdict"], "PASS", leg.caseName + ": the migrated case must expect the TS leg's verdict");
    if (leg.isPack) {
      for (const forbidden of ["target", "args", "context"]) {
        assert.equal(Object.hasOwn(entry, forbidden), false, leg.caseName + ": a case may not override " + forbidden);
      }
    }
  }
});

test("every TS check is represented in the JSON case and no JSON check is invented", () => {
  for (const leg of LEGS) {
    const tsNames = Object.keys(leg.definition.checks);
    const jsonNames = (caseOf(leg)["checks"] as { name: string }[]).map((check) => check.name);
    const result = census(tsNames, jsonNames);
    assert.deepEqual(result.missing, [], leg.caseName + ": the JSON case dropped TS checks");
    assert.deepEqual(result.orphans, [], leg.caseName + ": the JSON case asserts things the TS leg never did");
    assert.equal(new Set(jsonNames).size, jsonNames.length, leg.caseName + ": check names must be unique");
  }
});

test("each carrier case reproduces its TS leg: outcome, calls, verdict and failures", async (t) => {
  for (const leg of LEGS) {
    await t.test("r14/r15 " + leg.carrier + "--" + leg.caseName, async () => {
      const compared = await withRoot(async (root) => {
        const ts = await runTsLeg(leg, root);
        const json = ran(await runCase(leg, root));
        return { ts, json: json.run };
      });
      const { ts, json } = compared;

      assert.equal(json.execution.outcome, ts.execution.outcome, leg.caseName + ": execution outcome diverged");
      assert.deepEqual(
        json.calls.map((call) => ({ key: call.key, occurrence: call.occurrence })),
        ts.calls.map((call) => ({ key: call.key, occurrence: call.occurrence })),
        leg.caseName + ": the launch sequence diverged",
      );
      assert.deepEqual(paramsOf(json.calls), paramsOf(ts.calls), leg.caseName + ": a dispatch carried different params");
      assert.equal(json.verdict, ts.verdict, leg.caseName + ": the verdict diverged");
      assert.deepEqual(failedChecksOf(json), failedChecksOf(ts), leg.caseName + ": the failure set diverged");
      assert.deepEqual(failedChecksOf(json), [], leg.caseName + ": the migrated case must be green on the same evidence the TS leg is green on");
    });
  }
});

/**
 * Directory reconciliation (the guard this migration was missing until review round
 * 1): the table is hand-written, so a new leg committed to a carrier directory must
 * turn this red. Without it, "no leg was silently skipped" is a claim, not a check.
 */
test("the migration table mirrors the committed legs file for file", () => {
  for (const directory of LEG_DIRECTORIES) {
    const files = LEGS.filter((leg) => leg.scenarioFile.startsWith(directory + "/")).map((leg) => leg.file);
    assert.notEqual(files.length, 0, "no table row points at " + directory);
    const result = reconcileDirectory(directory, files);
    assert.deepEqual(result.missing, [], "a committed leg has no migration row: " + JSON.stringify(result.missing));
    assert.deepEqual(result.orphans, [], "a table row names a leg that is no longer committed: " + JSON.stringify(result.orphans));
  }
});

/** The reconciliation rule must bite, proven on a directory this test owns. */
test("the reconciliation guard flags an extra and a missing leg", () => {
  const root = mkdtempSync("/mnt/tmp/pws-c1-reconcile-");
  try {
    writeFileSync(root + "/definition.ts", "export {};\n");
    writeFileSync(root + "/leg-one.ts", "export {};\n");
    writeFileSync(root + "/leg-two.ts", "export {};\n");
    writeFileSync(root + "/notes.md", "not a leg\n");
    const name = root.split("/").pop() ?? "";
    const result = reconcileDirectory(root, ["leg-one.ts", "leg-gone.ts"]);
    assert.deepEqual(result.missing, [name + "/leg-two.ts"], "a committed leg with no row must be named");
    assert.deepEqual(result.orphans, [name + "/leg-gone.ts"], "a row with no committed leg must be named");
    assert.deepEqual(reconcileDirectory(root, ["leg-one.ts", "leg-two.ts"]), { missing: [], orphans: [] }, "definition.ts and non-TS files are not legs");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** Guards the table itself: every leg must be reachable, so a copy-paste slip cannot hide. */
test("the table covers both carriers completely", () => {
  const counts = new Map<string, number>();
  for (const leg of LEGS) counts.set(leg.carrier, (counts.get(leg.carrier) ?? 0) + 1);
  assert.deepEqual([...counts.entries()].sort(), [
    ["wayfinder-a552", 11],
    ["wayfinder-a554", 1],
    ["wayfinder-a554-r3-converge", 1],
    ["wayfinder-a554-verify", 1],
    ["wayfinder-a555", 1],
    ["wayfinder-a561", 1],
    ["wayfinder-a562", 1],
    ["delivery", 13],
  ]);
  assert.equal(new Set(LEGS.map((leg: MigrationLeg) => leg.docPath + "#" + leg.caseName)).size, LEGS.length, "one leg per document+case");
});
