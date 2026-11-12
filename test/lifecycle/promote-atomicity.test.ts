import test from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promoteCandidate } from "../../src/lifecycle/index.ts";
import type { LifecycleRefusal, PromotionRequest, PromotionResult } from "../../src/lifecycle/types.ts";
import { makePromotionFixture, reviewFor, type PromotionFixture } from "./support.ts";

/**
 * The promotion transaction (lifecycle #40 section 8; ticket #61).
 *
 * "移动与 index 采用 staging→校验→原子换入；任一步失败都回滚到无新 catalog 文件/
 * 无新 index 的一致状态，禁止半个 index 指向不存在文件."
 *
 * Each failure below is injected at a *named* commit step, and the assertion is the
 * whole tree: the file set under the catalog, the index bytes, the candidate and
 * the absence of staging residue. "No half state" is only measured if the failure
 * is followed by a byte-level comparison with the pre-promotion snapshot.
 */
const CANDIDATE = "workflow-closeout/single-case.scenario.json";
const WITNESS = "scenarios/catalog/workflow-closeout/witness-case.scenario.json";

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

function stages(fixture: PromotionFixture): readonly string[] {
  return fixture.tree().filter((path) => path.includes(".promotion-"));
}

/** A catalog with one published row and one index file, so rollback has bytes to restore. */
function seededFixture(): { fixture: PromotionFixture; candidatePath: string; candidateBytes: Buffer } {
  const fixture = makePromotionFixture();
  const witnessPath = fixture.pathOf(WITNESS);
  fixture.writeIndex([
    {
      reference: "workflow-closeout/witness-case",
      path: WITNESS,
      sha256: fixture.sha256Of(witnessPath),
      case: "witness-case",
    },
  ]);
  const candidatePath = fixture.writeCandidate(CANDIDATE, fixture.candidate());
  return { fixture, candidatePath, candidateBytes: readFileSync(candidatePath) };
}

test("a successful promotion is the control: the index really changes", async () => {
  const { fixture, candidatePath } = seededFixture();
  try {
    const before = fixture.snapshot();
    const promoted = await promoteCandidate(request(fixture, candidatePath));
    assert.equal(promoted.ok, true, promoted.ok ? "" : `refused with ${promoted.refusal.code}: ${promoted.refusal.message}`);
    const after = fixture.snapshot();
    assert.notEqual(after.indexSha256, before.indexSha256, "the index was rebuilt, not left alone");
    assert.deepEqual([...after.files].sort(), [...before.files, "workflow-closeout/single-case.scenario.json"].sort());
    assert.deepEqual(stages(fixture), []);
  } finally {
    fixture.dispose();
  }
});

test("an index commit failure rolls the whole promotion back to the pre-promotion tree", async () => {
  const { fixture, candidatePath, candidateBytes } = seededFixture();
  try {
    const before = fixture.snapshot();
    const result = await promoteCandidate(
      request(fixture, candidatePath, {
        faults: {
          beforeIndexCommit: () => {
            throw new Error("simulated index commit failure");
          },
        },
      }),
    );
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "index-commit-failed");
    assert.match(refusal.message, /simulated index commit failure/u);
    assert.match(refusal.message, /rolled back/u, "the refusal states that the transaction was undone");

    assert.deepEqual(fixture.snapshot(), before, "the catalog directory AND the index are byte-identical to before");
    assert.equal(existsSync(candidatePath), true, "the candidate is back where it was");
    assert.deepEqual(readFileSync(candidatePath), candidateBytes, "with the same bytes");
    assert.deepEqual(stages(fixture), [], "the staging directory was removed");
  } finally {
    fixture.dispose();
  }
});

test("a file commit failure leaves the tree untouched", async () => {
  const { fixture, candidatePath, candidateBytes } = seededFixture();
  try {
    const before = fixture.snapshot();
    const result = await promoteCandidate(
      request(fixture, candidatePath, {
        faults: {
          beforeFileCommit: () => {
            throw new Error("simulated file commit failure");
          },
        },
      }),
    );
    assert.equal(refusalOf(result).code, "file-commit-failed");
    assert.deepEqual(fixture.snapshot(), before);
    assert.deepEqual(readFileSync(candidatePath), candidateBytes);
    assert.deepEqual(stages(fixture), []);
  } finally {
    fixture.dispose();
  }
});

test("a read-back that does not match the reviewed bytes is rolled back, not published", async () => {
  const { fixture, candidatePath, candidateBytes } = seededFixture();
  try {
    const before = fixture.snapshot();
    const planned = join(fixture.catalogRoot, CANDIDATE);
    const result = await promoteCandidate(
      request(fixture, candidatePath, {
        faults: {
          beforeVerification: () => {
            appendFileSync(planned, " ");
          },
        },
      }),
    );
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "verification-failed");
    assert.deepEqual(fixture.snapshot(), before, "both the file and the index went back");
    assert.equal(existsSync(planned), false, "the tampered file is gone");
    assert.deepEqual(readFileSync(candidatePath), candidateBytes);
    assert.deepEqual(stages(fixture), []);
  } finally {
    fixture.dispose();
  }
});
