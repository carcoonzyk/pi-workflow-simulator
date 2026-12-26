/**
 * The published patch relations (ticket #63, review round 2 blocker B1 item 1).
 *
 * The legacy TypeScript tests asserted that every authored "fix" leg is *derived*
 * from the frozen defect bytes by one patch function in `test/fixtures/*-patches.ts`,
 * and that the derivation changes nothing else. Those tests were retired with the
 * TypeScript legs, and the patches briefly had no consumer at all - so the relation
 * "the fix is exactly the documented edit" was true only by inspection.
 *
 * This file restores the relation against the **published** bytes: every defect and
 * fix leg is resolved through a shipped catalog document (`target.path`), the
 * document's own `target.sha256` is checked against the bytes it points at, and the
 * patch is applied to those bytes. A hand edit on either side - or a document that
 * quietly declares a digest it no longer ships - reds here.
 *
 * Direction note: R1/R2/R3/R7 patch defect -> fix; R4 is the reverse (history fixed
 * that one, so the defect leg is the revert) and its patch therefore runs fix ->
 * defect.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyR1Fix, applyR2Fix } from "../fixtures/parallel-chains-patches.ts";
import { applyVerdictLineFix, VERDICT_ANCHORS, VERDICT_LINE_HELPER } from "../fixtures/pipeline-lanes-patches.ts";
import { applyR3Fix } from "../fixtures/truncation-patches.ts";
import { applyR4Defect } from "../fixtures/wave-gate-patches.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** One leg point as the catalog publishes it, plus the bytes it really has. */
interface PublishedTarget {
  readonly document: string;
  readonly caseName: string | null;
  readonly path: string;
  readonly declaredSha256: string;
  readonly actualSha256: string;
  readonly bytes: string;
}

function sha256(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

/** Resolves one leg (a single scenario or one pack case) to the bytes it simulates. */
function publishedTarget(document: string, caseName: string | null = null): PublishedTarget {
  const doc = JSON.parse(readFileSync(join(ROOT, document), "utf8")) as Record<string, unknown>;
  const holder =
    caseName === null
      ? doc
      : ((doc["cases"] as Record<string, unknown>[] | undefined) ?? []).find((entry) => entry["name"] === caseName);
  assert.ok(holder !== undefined, document + " no longer publishes the case " + String(caseName));
  const target = (holder["target"] ?? doc["target"]) as { readonly path: string; readonly sha256: string };
  const bytes = readFileSync(join(ROOT, target.path), "utf8");
  return {
    document,
    caseName,
    path: target.path,
    declaredSha256: target.sha256,
    actualSha256: sha256(bytes),
    bytes,
  };
}

/** Lines removed/added between two texts, counted as multisets (an insert shifts nothing). */
function lineDelta(before: string, after: string): { readonly removed: number; readonly added: number } {
  const counts = new Map<string, number>();
  for (const line of before.split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);
  for (const line of after.split("\n")) counts.set(line, (counts.get(line) ?? 0) - 1);
  let removed = 0;
  let added = 0;
  for (const delta of counts.values()) {
    if (delta > 0) removed += delta;
    else added -= delta;
  }
  return { removed, added };
}

const LEGS = {
  r1Defect: publishedTarget("scenarios/catalog/retry-context-continuity/parallel-chains-r1-defect.scenario.json"),
  r1Fix: publishedTarget("scenarios/catalog/retry-context-continuity/parallel-chains-r1-fix.scenario.json"),
  r2Defect: publishedTarget("scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-defect.scenario.json"),
  r2Fix: publishedTarget("scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-fix.pack.json", "fix-undelivered-not-counted"),
  r3Defect: publishedTarget("scenarios/catalog/infra-fault-budget/parallel-chains-r3-defect.pack.json", "defect-truncation-burns-round"),
  r3Fix: publishedTarget("scenarios/catalog/infra-fault-budget/parallel-chains-r3-fix.scenario.json"),
  r4Fix: publishedTarget("scenarios/catalog/wave-closing-denominator/wave-gate-fix.scenario.json"),
  r4Defect: publishedTarget("scenarios/catalog/wave-closing-denominator/wave-gate-defect.scenario.json"),
  r7Defect: publishedTarget("scenarios/catalog/verdict-line-authority/pipeline-lanes-defect.scenario.json"),
  r7Fix: publishedTarget("scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json", "fix-verdict-line-only"),
} as const;

/** The two defect lines the frozen `parallel-chains` carrier must still carry. */
const DEFECT_LINES = {
  r1: "task: reviewerTask(t, round && null),",
  r2: "const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output));",
} as const;

/** The frozen 13-signature `INFRA_RE` line, verbatim. */
const DEFECT_INFRA_LINE =
  "const INFRA_RE = /aborted|provider returned error|stall|timed?\\s*out|timeout|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed|overloaded|rate limit|\\b429\\b|\\b50[234]\\b/i;";

/** Lines R3's boundary says must not move ("只动错误分类"): the ceilings, not the classifier. */
const R3_OUT_OF_SCOPE_LINES = [
  "const PASS_RE = /VERDICT\\s*[:：]\\s*(?:\\*\\*|__|`)?\\s*PASS/i;",
  "    if (isInfra(r) && k < 2) return grade(t, round, w, k + 1);",
  "    if (isInfra(w) && w && w.runId) {",
];

/** The historical pre-fix denominator (wave-gate `7414663`) and the #14 fix, verbatim. */
const R4_HISTORICAL_BLOCK = [
  "\t// 多波收口：只有「本波每条 lane 都过审」且「集成 + 审计双绿」才算 done",
  "\tconst waveOk = gated && passed.length === waveLanes.length;",
].join("\n");
const R4_FIXED_STATEMENT = "\tconst waveOk = gated && passed.length === lanesToRun.length;";

test("every published leg point declares the digest of the bytes it simulates", () => {
  for (const [name, leg] of Object.entries(LEGS)) {
    assert.equal(leg.path.startsWith("scenarios/catalog/"), true, name + " must point at a shipped catalog asset, saw " + leg.path);
    assert.equal(leg.declaredSha256, leg.actualSha256, name + ": " + leg.document + " declares a digest the shipped bytes do not have");
  }
  // The same frozen carrier is shipped once per family that replays it; the guard
  // reads both copies, so a divergent copy cannot hide behind the other one.
  assert.equal(LEGS.r1Defect.bytes, LEGS.r2Defect.bytes, "R1 and R2 replay one frozen carrier, not two drifting copies");
  assert.equal(LEGS.r2Defect.bytes, LEGS.r3Defect.bytes, "R3 replays the same frozen carrier as R1/R2");
});

test("R1 and R2 are each exactly one patch of the frozen carrier, and neither fixes the other incident", () => {
  const defect = LEGS.r1Defect.bytes;
  const r1 = applyR1Fix(defect);
  const r2 = applyR2Fix(defect);

  assert.notEqual(r1, defect, "the R1 patch must change something");
  assert.notEqual(r2, defect, "the R2 patch must change something");
  assert.equal(r1, LEGS.r1Fix.bytes, "the published R1 fix must equal applyR1Fix(the published defect) byte for byte");
  assert.equal(r2, LEGS.r2Fix.bytes, "the published R2 fix must equal applyR2Fix(the published defect) byte for byte");

  // Size is pinned as well as content: a third, unadvertised edit to a "minimal"
  // fix leg would show up here even if the anchor text still matched.
  assert.deepEqual(lineDelta(defect, r1), { removed: 3, added: 3 }, "R1 is one threading change across three lines");
  assert.deepEqual(lineDelta(defect, r2), { removed: 1, added: 9 }, "R2 is one delivery gate replacing one line, plus one terminal branch");

  assert.ok(defect.includes(DEFECT_LINES.r1), "the frozen carrier must still carry the R1 defect line");
  assert.ok(defect.includes(DEFECT_LINES.r2), "the frozen carrier must still carry the R2 defect line");
  assert.ok(!r1.includes(DEFECT_LINES.r1), "the R1 fix must remove the R1 defect line");
  assert.ok(r1.includes(DEFECT_LINES.r2), "the R1 fix must not also fix R2");
  assert.ok(!r2.includes(DEFECT_LINES.r2), "the R2 fix must remove the R2 defect line");
  assert.ok(r2.includes(DEFECT_LINES.r1), "the R2 fix must not also fix R1");
});

test("R3 extends the environment vocabulary and touches nothing else", () => {
  const defect = LEGS.r3Defect.bytes;
  const fix = applyR3Fix(defect);
  assert.equal(defect.split(DEFECT_INFRA_LINE).length, 2, "the frozen target must still carry the 13-item INFRA_RE exactly once");
  assert.equal(fix, LEGS.r3Fix.bytes, "the published R3 fix must equal applyR3Fix(the published defect) byte for byte");
  assert.deepEqual(lineDelta(defect, fix), { removed: 1, added: 2 }, "R3 is one vocabulary line replaced by one comment plus the extended line");

  for (const line of R3_OUT_OF_SCOPE_LINES) assert.ok(fix.includes(line), "the R3 fix must not touch this line: " + line);
  for (const signature of ["truncated", "no finish event", "stream (?:closed|ended)"]) {
    assert.ok(fix.includes(signature), "the fixed vocabulary must carry the truncation signature " + signature);
  }
});

test("R4's defect leg is the documented one-block revert of the committed fix", () => {
  const fix = LEGS.r4Fix.bytes;
  const defect = applyR4Defect(fix);
  assert.equal(fix.split(R4_FIXED_STATEMENT).length, 2, "the frozen fix must carry the #14 denominator statement exactly once");
  assert.equal(defect, LEGS.r4Defect.bytes, "the published defect must equal applyR4Defect(the published fix) byte for byte");
  assert.equal(defect.split(R4_HISTORICAL_BLOCK).length, 2, "the historical pre-fix block must be restored verbatim, exactly once");
  assert.deepEqual(lineDelta(fix, defect), { removed: 5, added: 2 }, "R4 is the pre-fix block replacing the fixed block");
  assert.ok(!defect.includes(R4_FIXED_STATEMENT), "the defect must not keep the fixed denominator");
  assert.ok(!fix.includes("passed.length === waveLanes.length"), "the fix must not carry the pre-fix denominator");
});

test("R7's counterfactual is the documented patch of the frozen pipeline-lanes carrier", () => {
  const defect = LEGS.r7Defect.bytes;
  assert.equal(defect.split(VERDICT_ANCHORS.prelude).length, 2, "the frozen defect must carry the R7 prelude anchor exactly once");
  assert.equal(defect.split(VERDICT_ANCHORS.decision).length, 2, "the frozen defect must carry the R7 decision anchor exactly once");

  const fix = applyVerdictLineFix(defect);
  assert.equal(fix, LEGS.r7Fix.bytes, "the published R7 fix must equal applyVerdictLineFix(the published defect) byte for byte");
  assert.deepEqual(lineDelta(defect, fix), { removed: 1, added: 18 }, "R7 is the verdict-line helper plus one decision-line replacement");
  assert.ok(fix.includes(VERDICT_LINE_HELPER), "the fix must carry the helper verbatim");
});

test("the R7 counterfactual refuses a target whose anchors are gone instead of editing blindly", () => {
  const defect = LEGS.r7Defect.bytes;
  assert.throws(() => applyVerdictLineFix(defect.replace(VERDICT_ANCHORS.decision, "")), /no longer carries the two R7 anchors/u);
  assert.throws(() => applyVerdictLineFix(defect + VERDICT_ANCHORS.decision), /no longer carries the two R7 anchors/u);
});

test("a patch refuses a carrier it was not derived from, so no fix can be a blind copy", () => {
  const r7Defect = LEGS.r7Defect.bytes;
  const r4Fix = LEGS.r4Fix.bytes;
  assert.throws(() => applyR1Fix(r7Defect), /patch anchor is missing/u, "the R1 patch must refuse an unrelated carrier");
  assert.throws(() => applyR2Fix(r4Fix), /patch anchor is missing/u, "the R2 patch must refuse an unrelated carrier");
  assert.throws(() => applyR3Fix(r4Fix), /patch anchor is missing/u, "the R3 patch must refuse an unrelated carrier");
  assert.throws(() => applyR4Defect(r7Defect), /patch anchor is missing/u, "the R4 revert must refuse an unrelated carrier");
});
