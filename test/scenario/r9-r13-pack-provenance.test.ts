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
import {
  CARRIERS,
  LEG_ROWS,
  SCENARIO_ROOT,
  carrierDocument,
  carrierTarget,
  packagePath,
  witnessTarget,
} from "./r9-r13-pack.ts";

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

/**
 * The ticket pair one carrier's provenance must point at - issue *and* comment, both pinned
 * as literals. A `comment > 0` sentinel cannot tell an independent review apart from the
 * author's own preflight note, so the discriminating half is the value, not the sign.
 */
interface ProvenancePin {
  readonly decision: { readonly issue: string; readonly comment: number };
  readonly migration: { readonly issue: string; readonly comment: number };
}

/** R9-R13 were handed over as authored input by #71 and migrated by #67 (comment 9694 ruling, 9707 evidence). */
const R9_R13_PIN: ProvenancePin = {
  decision: { issue: "pi-workflow-simulator#71", comment: 9694 },
  migration: { issue: "pi-workflow-simulator#67", comment: 9707 },
};

/**
 * Carriers that were not part of the #67 migration declare their own pair instead of
 * inheriting it: R16/R17 were decided by the #80 Resolution (comment 9808) and are
 * migrated by #81, whose review fact is the independent reviewer's PASS verdict, #81/9837 -
 * not the author-side preflight note (comment 9831) that the round-0 review rejected, and
 * not the round-0 FAIL verdict it superseded.
 *
 * That pointer is a provenance fact, not a byte-for-byte binding: the twelve #67 carriers
 * likewise share one migration review comment (#67/9707), so a later review round does not
 * re-pin it - re-pinning would mint a fresh un-reviewed byte range every time.
 */
const PROVENANCE_PINS: Readonly<Record<string, ProvenancePin>> = {
  "clean-pass-4": {
    decision: { issue: "pi-workflow-simulator#80", comment: 9808 },
    migration: { issue: "pi-workflow-simulator#81", comment: 9837 },
  },
  "clean-pass-5": {
    decision: { issue: "pi-workflow-simulator#80", comment: 9808 },
    migration: { issue: "pi-workflow-simulator#81", comment: 9837 },
  },
};

/** Every carrier's pin: the twelve #67 carriers share one, the #81 carriers declare their own. */
function pinOf(carrier: string): ProvenancePin {
  return PROVENANCE_PINS[carrier] ?? R9_R13_PIN;
}

/** The carriers that legitimately inherit the #67 pin (asserted as a count by the census test). */
function carriersInheritingR9R13Pin(): readonly string[] {
  return FAMILIES.flatMap((family) => carriersOf(family)).filter((carrier) => PROVENANCE_PINS[carrier] === undefined);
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
      const pin = pinOf(carrier);
      assert.equal(provenance.decision.issue, pin.decision.issue, carrier + ": the resolution that decided this carrier is " + pin.decision.issue);
      assert.equal(provenance.decision.comment, pin.decision.comment, carrier + ": the decision comment is " + String(pin.decision.comment));
      // The migration is the verified pair, not "some positive integer": an author-side note
      // must be as red here as a wrong issue, or the reviewRef requirement is unfalsifiable.
      assert.deepEqual(provenance.migration, pin.migration, carrier + ": this migration must be the pinned review fact, not an author-side placeholder");
    }
  }
});

/** `reviewRef` of a published document: at the root, or in `meta` for a pack. */
function reviewRefOf(document: Record<string, unknown>, label: string): { readonly issue: string; readonly comment: number } {
  const root = document["reviewRef"];
  const meta = document["meta"] as Record<string, unknown> | undefined;
  const found = (root ?? meta?.["reviewRef"]) as { readonly issue: string; readonly comment: number } | undefined;
  assert.notEqual(found, undefined, label + ": a published document must name the review it was accepted under");
  return found as { readonly issue: string; readonly comment: number };
}

/**
 * The other half of the pin: the pointer the *product* carries, not only the provenance note.
 * A carrier and every witness of it must name the same comment, so an author-side note (the
 * round-0 rejection) and six hand-copied values drifting apart are both red here.
 */
test("every published carrier and witness points reviewRef at the pinned review comment", () => {
  let covered = 0;
  for (const carrier of CARRIERS) {
    const legs = LEG_ROWS.filter((row) => row.carrier === carrier);
    const first = legs[0];
    if (first === undefined) throw new Error(carrier + " has no legs");
    const pin = pinOf(carrier);
    assert.deepEqual(reviewRefOf(carrierDocument(first), carrier), pin.migration, carrier + ": reviewRef must be the review fact its provenance pins");
    covered += 1;
    for (const leg of legs) {
      const witnessPath = witnessTarget(leg).path;
      const witness = JSON.parse(readFileSync(witnessPath, "utf8")) as Record<string, unknown>;
      assert.deepEqual(reviewRefOf(witness, witnessPath), pin.migration, carrier + ": a witness must carry its carrier's review fact");
      covered += 1;
    }
  }
  assert.equal(covered, 41, "fourteen carriers and their twenty-seven witnesses must all be covered");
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
  assert.equal(declared.size, 14, "R9-R13 plus R16/R17 publish 14 carriers");
  // The five TypeScript directories this table used to mirror are gone (C5); the
  // expectation now lives entirely in the published documents, so the carrier count
  // is the reconciliation unit rather than the directory count.
  assert.equal(CARRIERS.length, 14, "the expectation list names fourteen carriers");
  // The shared #67 pin is not a wildcard: a carrier added without declaring its own
  // provenance pair would inherit a decision it was not made under.
  assert.deepEqual(
    [...carriersInheritingR9R13Pin()].sort(),
    [
      "bounded-rounds-r3",
      "clean-pass",
      "clean-pass-2",
      "clean-pass-3",
      "clean-pass-r1",
      "governed-lane",
      "hardening-r1",
      "loop",
      "loop-resume-rounds",
      "resume-guard-r2",
      "worker-fails-barrier",
      "worker-fails-barrier-2",
    ],
    "the #67 pin covers exactly the twelve C3 carriers; a new carrier must declare its own",
  );
});
