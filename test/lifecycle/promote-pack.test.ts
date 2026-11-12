import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promoteCandidate } from "../../src/lifecycle/index.ts";
import type { LifecycleRefusal, PromotionRequest, PromotionResult } from "../../src/lifecycle/types.ts";
import { makePromotionFixture, reviewFor, type PromotionFixture } from "./support.ts";

/**
 * Whole-pack promotion (contract #43 section 4; ticket #61 "整包审核").
 *
 * A pack is one file holding two or more Carrier Cases, so the review binds the
 * **pack** digest, every case's teeth are rerun, a broken sibling blocks the
 * build, and the move publishes one row per case - never a partial case set.
 */
const CANDIDATE = "workflow-closeout/carrier-pack.pack.json";
const FINAL = "workflow-closeout/carrier-pack.pack.json";

function packMeta(): Record<string, unknown> {
  return {
    family: "workflow-closeout",
    carrier: "carrier-pack",
    title: "Two-case pack",
    source: { kind: "incident", issues: ["pi-workflow-simulator#61"] },
    reviewRef: { issue: "pi-workflow-simulator#61", comment: 41 },
  };
}

function request(fixture: PromotionFixture, candidatePath: string, overrides: Partial<PromotionRequest> = {}): PromotionRequest {
  return {
    packageRoot: fixture.packageRoot,
    candidatesRoot: fixture.candidatesRoot,
    catalogRoot: fixture.catalogRoot,
    candidatePath,
    reviewer: "reviewer",
    requester: "author",
    reviewSource: reviewFor(fixture.sha256Of(candidatePath)),
    runTeeth: fixture.runTeeth,
    ...overrides,
  };
}

function refusalOf(result: PromotionResult): LifecycleRefusal {
  assert.equal(result.ok, false, "the promotion must refuse here");
  return result.ok ? (undefined as never) : result.refusal;
}

function twoCasePack(fixture: PromotionFixture, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return fixture.base.pack(
    [
      fixture.base.packCase("passing", { teeth: fixture.teethFor() }),
      fixture.base.packCase("failing", { teeth: fixture.teethFor() }),
    ],
    { meta: packMeta(), ...overrides },
  );
}

test("a pack moves as one file and publishes one index row per case", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, twoCasePack(fixture));
    const before = fixture.sha256Of(candidatePath);
    const result = await promoteCandidate(request(fixture, candidatePath));
    assert.equal(result.ok, true, result.ok ? "" : `refused with ${result.refusal.code}: ${result.refusal.message}`);
    if (!result.ok) return;

    assert.equal(result.receipt.reference, "workflow-closeout/carrier-pack");
    assert.deepEqual([...result.receipt.caseReferences].sort(), ["workflow-closeout/carrier-pack--failing", "workflow-closeout/carrier-pack--passing"]);
    assert.equal(result.receipt.catalogPath, join(fixture.catalogRoot, FINAL));
    assert.equal(existsSync(candidatePath), false);
    assert.equal(fixture.sha256Of(result.receipt.catalogPath), before, "the pack bytes are unchanged");

    assert.equal(result.receipt.teeth.length, 2, "every case's teeth were rerun, not just the first");
    assert.deepEqual([...result.receipt.teeth.map((rerun) => rerun.caseName)].sort(), ["failing", "passing"]);

    const indexPath = join(fixture.catalogRoot, "catalog.index.json");
    const index = JSON.parse(readFileSync(indexPath, "utf8")) as { scenarios: { reference: string; case: string; sha256: string; path: string }[] };
    const rows = index.scenarios.filter((entry) => entry.reference === "workflow-closeout/carrier-pack");
    assert.deepEqual([...rows.map((row) => row.case)].sort(), ["failing", "passing"]);
    assert.deepEqual([...new Set(rows.map((row) => row.sha256))], [before], "all rows quote the pack digest");
    assert.deepEqual([...new Set(rows.map((row) => row.path))], [`scenarios/catalog/${FINAL}`]);
  } finally {
    fixture.dispose();
  }
});

test("a pack whose second case is broken is refused as a whole", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(
      CANDIDATE,
      fixture.base.pack(
        [
          fixture.base.packCase("passing", { teeth: fixture.teethFor() }),
          fixture.base.packCase("broken", {
            teeth: fixture.teethFor(),
            checks: [{ name: "impossible", predicate: "predicate-that-does-not-exist@1" }],
          }),
        ],
        { meta: packMeta() },
      ),
    );
    const before = fixture.snapshot();
    const result = await promoteCandidate(request(fixture, candidatePath));
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "candidate-invalid");
    assert.match(refusal.message, /\/cases\/1/u, "the refusal points at the unselected sibling case");
    assert.deepEqual(fixture.snapshot(), before);
  } finally {
    fixture.dispose();
  }
});

test("a case that declares no teeth cannot be published", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(
      CANDIDATE,
      fixture.base.pack([fixture.base.packCase("passing", { teeth: fixture.teethFor() }), fixture.base.packCase("toothless")], { meta: packMeta() }),
    );
    const result = await promoteCandidate(request(fixture, candidatePath));
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "candidate-invalid");
    assert.match(refusal.message, /teeth/u);
    assert.match(refusal.message, /\/cases\/1/u);
  } finally {
    fixture.dispose();
  }
});

test("the same pack cannot be promoted twice", async () => {
  const fixture = makePromotionFixture();
  try {
    const first = fixture.writeCandidate(CANDIDATE, twoCasePack(fixture));
    const promoted = await promoteCandidate(request(fixture, first));
    assert.equal(promoted.ok, true, "the first promotion is the positive control");
    const second = fixture.writeCandidate("workflow-closeout/again.pack.json", twoCasePack(fixture));
    const refusal = refusalOf(await promoteCandidate(request(fixture, second)));
    assert.equal(refusal.code, "reference-conflict");
    assert.match(refusal.message, /workflow-closeout\/carrier-pack/u);
  } finally {
    fixture.dispose();
  }
});
