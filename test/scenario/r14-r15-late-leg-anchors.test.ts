import test from "node:test";
import assert from "node:assert/strict";
import { ALL_LEGS, LATE_LEGS, LEGS, LM_PINNED_SHA256, carrierDocument, carrierTarget, caseOf } from "./r14-r15-pack.ts";
import { LATE_RE_ANCHORED_LEGS, RE_ANCHORED_LEGS, RE_ANCHORED_LEGS_TOTAL } from "./r14-r15-pack-provenance.ts";

/**
 * The late R15 legs' authoring anchors (pi-workflow-simulator#75, review round 0 B1).
 *
 * #75 back-filled two legs from `main`. The first review found that the machine-readable
 * authoring anchor of `declared-zero-blockers-keeps-pass` had been labelled `pinned`
 * although the leg was added by `a0dd87d`, whose `definition.ts` still pinned
 * `8baa5bdf…`; only `db168ba` moved the pin to the shipped `be697301…`. A hand-written
 * label read by nobody is not provenance, so this file owns the facts instead:
 *
 * 1. **what the adding commit pinned** - a frozen digest per late leg with the
 *    `main <sha>:…/definition.ts` pointer it was read from (the authoring bytes are
 *    unrecoverable: `.pi/workflows` is untracked - exactly the R15 case of #69);
 * 2. **whether the leg is re-anchored** - derived from (1) against the carrier's pinned
 *    digest, never hand-written, and required to be recorded in the carrier's shipped
 *    `source.note` together with the decision that allows it (#69: a re-anchor needs an
 *    explicit evidence decision, never an automatic codemod);
 * 3. **the population** - the carrier's C1 re-anchor count plus the late legs must equal
 *    the recorded total, with the exact member set asserted, so a new late leg with a
 *    new anchor cannot slip in silently.
 */

/**
 * The digest the published carrier pins; asserted against the carrier, not assumed.
 */
const PINNED = "be697301786c61c00f8830aabb62aa7d3838e7c3dc3d344d8ce1297d2e27bd6e";

/** What the commit that ADDED each leg pinned, read from `main <sha>:…/definition.ts:21`. */
const EXPECTED = [
  {
    caseName: "declared-zero-blockers-keeps-pass",
    authoringSha256: "8baa5bdf50b71aaf78419f7d0193b8443005c9bda39b1250bb087b3b148fb3db",
    addedBy: "a0dd87d",
    reAnchored: true,
  },
  {
    caseName: "declared-blockers-still-repair",
    authoringSha256: PINNED,
    addedBy: "db168ba",
    reAnchored: false,
  },
] as const;

type Leg = (typeof ALL_LEGS)[number];

function lateLeg(caseName: string): Leg {
  const found = ALL_LEGS.find((leg) => leg.carrier === "delivery" && leg.caseName === caseName);
  assert.notEqual(found, undefined, "the census must carry the late leg " + caseName);
  return found as Leg;
}

/** The carrier's shipped source note: the second, independent statement of the anchors. */
function carrierNote(): string {
  const meta = carrierDocument(lateLeg("declared-blockers-still-repair"))["meta"] as Record<string, unknown>;
  const note = (meta["source"] as Record<string, unknown>)["note"];
  assert.equal(typeof note, "string", "the carrier must keep a source note: it is where a re-anchor is recorded in shipped bytes");
  return note as string;
}

test("a late leg may not be labelled pinned unless its own adding commit pinned the pinned digest", () => {
  for (const expected of EXPECTED) {
    const leg = lateLeg(expected.caseName);
    const wanted = expected.reAnchored ? "ts-module" : "pinned";
    assert.equal(
      leg.authoredAt,
      wanted,
      expected.caseName +
        " was added by main " +
        expected.addedBy +
        ", which pinned " +
        expected.authoringSha256 +
        "; its authoring anchor therefore classifies as '" +
        wanted +
        "'. Labelling it '" +
        leg.authoredAt +
        "' hides the re-anchor from every guard that reads the label.",
    );
  }
});

test("the shipped carrier note records every re-anchored late leg's digest, commit and decision", () => {
  const note = carrierNote();
  assert.equal(carrierTarget(lateLeg("declared-blockers-still-repair")).sha256, PINNED, "fixture precondition: the frozen pinned digest is the digest the carrier really pins");
  for (const expected of EXPECTED.filter((entry) => entry.reAnchored)) {
    assert.ok(note.includes(expected.authoringSha256), "the note must name the authoring digest " + expected.authoringSha256 + " of " + expected.caseName);
    assert.ok(note.includes("main " + expected.addedBy), "the note must name the commit that pinned the authoring digest (main " + expected.addedBy + ")");
  }
  assert.ok(note.includes(PINNED), "the note must name the digest the carrier pins instead");
  assert.match(note, /pi-workflow-simulator#69/u, "the note must cite the evidence decision that allows the re-anchor (#69)");
});

test("each late leg freezes the digest its adding commit pinned, with the pointer it was read from", () => {
  assert.equal(LM_PINNED_SHA256, PINNED, "the frozen pinned digest must be the one this guard expects");
  assert.equal(LATE_LEGS.length, EXPECTED.length, "the late census and the frozen expectations must name the same number of legs");
  for (const expected of EXPECTED) {
    const leg = LATE_LEGS.find((entry) => entry.caseName === expected.caseName);
    assert.notEqual(leg, undefined, "the late census must carry " + expected.caseName);
    assert.equal(leg?.authoringSha256, expected.authoringSha256, expected.caseName + ": the frozen authoring digest must be the digest its adding commit pinned");
    assert.equal(
      leg?.authoringEvidence,
      "main " + expected.addedBy + ":scenarios/r15-delivery/definition.ts:21",
      expected.caseName + ": the anchor must point at the definition.ts line it was read from",
    );
    // The label is derived from the digest, never hand-written: this is the assertion that
    // the first version of the table failed (it claimed `pinned` for a re-anchored leg).
    assert.equal(
      leg?.authoredAt,
      expected.authoringSha256 === LM_PINNED_SHA256 ? "pinned" : "ts-module",
      expected.caseName + ": authoredAt must be derived from the frozen anchor",
    );
  }
});

test("the re-anchor population counts the late legs: C1 plus late equals the recorded total", () => {
  const carried = LEGS.filter((leg) => leg.authoredAt !== "pinned").length;
  assert.equal(carried, RE_ANCHORED_LEGS, "the carried C1 population must stay the recorded 25");
  const late = LATE_LEGS.filter((leg) => leg.authoringSha256 !== LM_PINNED_SHA256);
  assert.equal(late.length, LATE_RE_ANCHORED_LEGS, "the late re-anchored population must be the recorded count");
  assert.equal(RE_ANCHORED_LEGS_TOTAL, RE_ANCHORED_LEGS + LATE_RE_ANCHORED_LEGS, "the total must be the sum of both populations");
  assert.equal(carried + late.length, RE_ANCHORED_LEGS_TOTAL, "every re-anchored leg must be counted exactly once");
  assert.deepEqual(late.map((leg) => leg.carrier + "--" + leg.caseName).sort(), ["delivery--declared-zero-blockers-keeps-pass"], "the late re-anchored population must be exactly the leg whose adding commit pinned another digest");
});

test("the late re-anchor population is exactly the legs whose adding commit pinned another digest", () => {
  const latePinned = LATE_LEGS.filter((leg) => leg.authoringSha256 === LM_PINNED_SHA256).map((leg) => leg.caseName);
  assert.deepEqual(latePinned, ["declared-blockers-still-repair"], "a late leg authored at the pinned digest must not be counted as re-anchored");
  assert.equal(new Set(LATE_LEGS.map((leg) => leg.caseName)).size, ALL_LEGS.length - LEGS.length, "a late leg may be censused once");
});

test("both late legs still publish their cases and teeth, so the anchor guard cannot pass on a deleted leg", () => {
  for (const expected of EXPECTED) {
    const published = caseOf(lateLeg(expected.caseName)) as Record<string, unknown>;
    assert.equal(published["name"], expected.caseName);
    const controls = (published["teeth"] as { controls?: unknown[] } | undefined)?.controls ?? [];
    assert.equal(controls.length, 1, expected.caseName + " must keep exactly one teeth control");
  }
});
