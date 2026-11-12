/**
 * R9-R13 provenance metadata (lane C3, pi-workflow-simulator#67).
 *
 * C1 introduced the shape for the two re-anchored carriers: the authoring-time digest lives
 * in a machine-readable sibling document rather than in prose a guard has to scrape
 * (`test/scenario/r14-r15-pack-provenance.ts`). R9-R13 were authored against the bytes they
 * still replay, so `authoring.sha256 === target.sha256` here - but the *shape* is the same,
 * so the evidence claim at map #37 close-out is one口径 for all 25+27 legs and no leg is a
 * hole a census cannot check.
 *
 * Two things are asserted, and they are independent:
 *
 * - **agreement** - the metadata, the carrier's own `target` block and the bytes on disk are
 *   one digest, and the documents list is exactly the carrier's own documents;
 * - **census** - in both directions: a carrier without provenance and a provenance document
 *   no carrier owns are both failures.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import { CARRIERS, LEG_ROWS, SCENARIO_ROOT, carrierTarget, packagePath } from "./r9-r13-pack.ts";

interface Provenance {
  readonly provenanceVersion: number;
  readonly carrier: string;
  readonly documents: readonly string[];
  readonly target: { readonly path: string; readonly sha256: string };
  readonly authoring: { readonly sha256: string; readonly recordedBy: string; readonly recoverable: boolean; readonly evidence: string };
  readonly decision: { readonly issue: string; readonly comment: number };
  readonly migration: { readonly issue: string; readonly comment: number };
}

const FAMILIES = ["round-loop-gating", "governed-lane-barrier"] as const;

function carriersOf(family: string): readonly string[] {
  return [...new Set(LEG_ROWS.filter((row) => row.document.startsWith("scenarios/catalog/" + family + "/")).map((row) => row.carrier))].sort();
}

function provenancePath(family: string, carrier: string): string {
  return join(SCENARIO_ROOT, "catalog", family, "provenance", carrier + ".json");
}

test("every carrier records machine-readable provenance that agrees with its own target", () => {
  for (const family of FAMILIES) {
    for (const carrier of carriersOf(family)) {
      const path = provenancePath(family, carrier);
      assert.equal(existsSync(path), true, carrier + " has no provenance document");
      const provenance = JSON.parse(readFileSync(path, "utf8")) as Provenance;
      assert.equal(provenance.provenanceVersion, 1);
      assert.equal(provenance.carrier, carrier, "the provenance document names a different carrier");

      const documents = [...new Set(LEG_ROWS.filter((row) => row.carrier === carrier).map((row) => row.document))].sort();
      assert.deepEqual([...provenance.documents].sort(), documents, carrier + ": the documents list must be exactly this carrier's documents");

      const carrierRow = LEG_ROWS.find((row) => row.carrier === carrier);
      if (carrierRow === undefined) throw new Error(carrier + " has no legs");
      const target = carrierTarget(carrierRow);
      assert.deepEqual(provenance.target, target, carrier + ": provenance pins a different target");
      assert.equal(sha256Bytes(readFileSync(packagePath(target.path))), target.sha256, carrier + ": the pinned digest is not the bytes on disk");

      // Authoring bytes == pinned bytes for R9-R13: the authored modules were not re-anchored.
      assert.equal(provenance.authoring.sha256, provenance.target.sha256, carrier + ": R9-R13 must not claim a re-anchor they did not have");
      assert.equal(provenance.authoring.recoverable, true, carrier + ": the authoring bytes are the published asset, so they are recoverable");
      assert.equal(provenance.authoring.recordedBy.length > 0, true, carrier + ": the record must name how the authoring digest was obtained");
      assert.equal(provenance.authoring.evidence.length > 0, true, carrier + ": the record must name where the authoring bytes come from");
      assert.equal(provenance.decision.issue, "pi-workflow-simulator#71", carrier + ": the authored-input handover decision is #71");
      assert.equal(provenance.decision.comment, 9694, carrier + ": the ruling comment is 9694");
      assert.equal(provenance.migration.issue, "pi-workflow-simulator#67", carrier + ": this migration is #67");
    }
  }
});

test("provenance census: no carrier is missing one, and no document is orphaned", () => {
  const declared = new Set(FAMILIES.flatMap((family) => carriersOf(family).map((carrier) => family + "/" + carrier)));
  const onDisk = new Set<string>();
  for (const family of FAMILIES) {
    const directory = join(SCENARIO_ROOT, "catalog", family, "provenance");
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".json"))) {
      onDisk.add(family + "/" + file.replace(/\.json$/, ""));
    }
  }
  const missing = [...declared].filter((entry) => !onDisk.has(entry)).sort();
  const orphans = [...onDisk].filter((entry) => !declared.has(entry)).sort();
  assert.deepEqual(missing, [], "a carrier with no provenance document");
  assert.deepEqual(orphans, [], "a provenance document no carrier owns");
  assert.equal(declared.size, 12, "R9-R13 publish 12 carriers");
  // The five TypeScript directories this table used to mirror are gone (C5); the
  // expectation now lives entirely in the published documents, so the carrier count
  // is the reconciliation unit rather than the directory count.
  assert.equal(CARRIERS.length, 12, "the expectation list names twelve carriers");
});
