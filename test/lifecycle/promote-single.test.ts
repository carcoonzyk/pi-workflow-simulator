import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCatalogIndex } from "../../src/catalog/document.ts";
import { createLocator, promoteCandidate, scanCandidates, scanCatalog } from "../../src/lifecycle/index.ts";
import type { LifecycleRefusal, PromotionRequest, PromotionResult } from "../../src/lifecycle/types.ts";
import { loadJsonScenario } from "../../src/scenario/json/load.ts";
import { FAILING_CHECK, makePromotionFixture, reviewFor, WITNESS_REFERENCE, type PromotionFixture } from "./support.ts";

/**
 * The happy path and the conflict path of a promotion (lifecycle #40 sections 3-4;
 * ticket #61: "PASS 移动前后字节/reference 不变").
 *
 * The move is a *move*: the candidate path stops existing, the catalog path starts
 * existing, and the bytes, the sha and the reference are identical before and
 * after. The index is rebuilt from the staged tree, so the published row is
 * produced by A4's builder rather than assembled here.
 */
const CANDIDATE = "workflow-closeout/single-case.scenario.json";
const FINAL = "workflow-closeout/single-case.scenario.json";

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

function indexPath(fixture: PromotionFixture): string {
  return join(fixture.catalogRoot, "catalog.index.json");
}

test("PASS moves the exact bytes into the catalog and rebuilds the index", async () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const before = fixture.sha256Of(candidatePath);
    const bytesBefore = readFileSync(candidatePath);
    const result = await promoteCandidate(request(fixture, candidatePath));
    assert.equal(result.ok, true, result.ok ? "" : `refused with ${result.refusal.code}: ${result.refusal.message}`);
    if (!result.ok) return;
    const receipt = result.receipt;

    assert.equal(receipt.sha256, before, "the receipt quotes the digest of the bytes that moved");
    assert.equal(receipt.reviewSha256, before, "the receipt quotes the digest the reviewer bound");
    assert.equal(receipt.reference, "workflow-closeout/single-case");
    assert.deepEqual([...receipt.caseReferences], ["workflow-closeout/single-case"]);
    assert.equal(receipt.catalogPath, join(fixture.catalogRoot, FINAL));
    assert.equal(existsSync(candidatePath), false, "a promotion is a move, not a copy");
    assert.equal(existsSync(receipt.catalogPath), true);
    assert.deepEqual(readFileSync(receipt.catalogPath), bytesBefore, "the bytes are unchanged by the move");
    assert.equal(fixture.sha256Of(receipt.catalogPath), before);

    // The reference is re-derived from the moved document by A1, not restated here.
    const loaded = loadJsonScenario({ path: receipt.catalogPath });
    assert.equal(loaded.ok, true);
    if (loaded.ok) {
      assert.equal(loaded.scenario.identity.reference, "workflow-closeout/single-case");
      assert.equal(loaded.scenario.identity.sourceKind, "catalog");
      assert.equal(loaded.scenario.identity.sha256, before);
    }

    const parsed = parseCatalogIndex(JSON.parse(readFileSync(indexPath(fixture), "utf8")), indexPath(fixture));
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      const row = parsed.index.scenarios.find((entry) => entry.reference === "workflow-closeout/single-case");
      assert.ok(row, "the promoted scenario is published");
      assert.equal(row.case, "single-case");
      assert.equal(row.sha256, before);
      assert.equal(row.path, `scenarios/catalog/${FINAL}`);
    }
    assert.equal(receipt.index.path, indexPath(fixture));
    assert.equal(receipt.index.entries, 2, "the witness row and the promoted row");

    assert.equal(receipt.teeth.length, 1);
    assert.equal(receipt.teeth[0]?.reference, WITNESS_REFERENCE);
    assert.equal(receipt.teeth[0]?.verdict, "VIOLATION");
    assert.deepEqual([...(receipt.teeth[0]?.failedChecks ?? [])], [FAILING_CHECK]);
    assert.equal(receipt.teeth[0]?.sha256Before, receipt.teeth[0]?.sha256After, "the rerun was a read");

    assert.deepEqual(
      fixture.tree().filter((path) => path.includes(".promotion-")),
      [],
      "no staging directory survives the promotion",
    );
  } finally {
    fixture.dispose();
  }
});

test("a second document claiming the same reference is refused instead of overwriting the catalog", async () => {
  const fixture = makePromotionFixture();
  try {
    const first = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const promoted = await promoteCandidate(request(fixture, first));
    assert.equal(promoted.ok, true, "the first promotion is the positive control");

    const second = fixture.writeCandidate("workflow-closeout/again.scenario.json", fixture.candidate({ meta: { family: "workflow-closeout", name: "single-case", title: "Same identity" } }));
    const secondBytes = readFileSync(second);
    const result = await promoteCandidate(request(fixture, second));
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "reference-conflict");
    assert.match(refusal.message, /workflow-closeout\/single-case/u);
    assert.deepEqual(readFileSync(second), secondBytes, "the refused candidate is untouched");
  } finally {
    fixture.dispose();
  }
});

test("two candidates of one reference in the same branch block each other", async () => {
  const fixture = makePromotionFixture();
  try {
    const first = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const peer = fixture.writeCandidate("workflow-closeout/peer.scenario.json", fixture.candidate({ meta: { family: "workflow-closeout", name: "single-case", title: "Peer" } }));
    const result = await promoteCandidate(request(fixture, first));
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "reference-conflict");
    assert.match(refusal.message, /peer\.scenario\.json/u, "the conflict names the competing candidate");
    assert.equal(existsSync(peer), true);
  } finally {
    fixture.dispose();
  }
});

test("the locator resolves catalog scenarios and candidate peers by reference", () => {
  const fixture = makePromotionFixture();
  try {
    const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
    const input = { packageRoot: fixture.packageRoot, candidatesRoot: fixture.candidatesRoot, catalogRoot: fixture.catalogRoot };
    const catalog = scanCatalog(input);
    const candidates = scanCandidates(input);
    assert.equal(catalog.ok, true);
    assert.equal(candidates.ok, true);
    if (!catalog.ok || !candidates.ok) return;
    const locate = createLocator([...catalog.value, ...candidates.value]);
    const witness = locate(WITNESS_REFERENCE);
    assert.equal(witness?.path, fixture.pathOf("scenarios/catalog/workflow-closeout/witness-case.scenario.json"));
    assert.equal(witness?.caseName, null);
    const promoted = locate("workflow-closeout/single-case");
    assert.equal(promoted?.path, candidatePath);
    assert.equal(promoted?.caseName, null);
    assert.equal(locate("workflow-closeout/unknown"), null);
  } finally {
    fixture.dispose();
  }
});
