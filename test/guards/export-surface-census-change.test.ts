import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  cleanup,
  codes,
  diagnosticsFor,
  expectReport,
  makeSandboxRoot,
  runEntry,
  sha256,
  workspace,
  writeProject,
  writeReplay,
  writeText,
} from "../fixtures/export-surface/harness.ts";
import { baselineLine, populationOf, writeRegistry } from "../fixtures/export-surface/ledger.ts";
import { commitAll, pinAnchor, revParse, setOriginMain } from "../fixtures/export-surface/git-anchor.ts";

/**
 * Reviewed census re-freeze teeth (pi-workflow-simulator#98, ADR #89 section 5).
 *
 * The ratchet compares the ledger with the copy at the base commit, which is the right
 * rule for ordinary code changes: debt may only shrink. It is the *wrong* rule for a
 * census input change, because the input itself moved (knip's source mapping, a newly
 * audited production entry), so the identity set legitimately changes and every newly
 * visible finding looks like freshly minted debt.
 *
 * The mechanism: the manifest carries a signed `censusChange` that names, identity by
 * identity, which additions and removals the re-freeze reviewed, bound by digest to a
 * three-way-diff evidence file. An addition the signature does not name is still
 * BASELINE_MUTATED, so the signature is a review record, never a whitelist.
 */
const SANDBOX = makeSandboxRoot("export-surface-census-change");
after(() => cleanup(SANDBOX));

const OLD = "exports:src/alpha/old.ts#gadget";
const ADDED = "exports:src/alpha/old.ts#spring";
const GHOST = "exports:src/alpha/old.ts#ghost";
const EVIDENCE = "config/export-surface/census-change/fixture.json";

function rawReport(names: readonly string[]): string {
  return JSON.stringify({ issues: [{ file: "src/alpha/old.ts", exports: names.map((name, index) => ({ name, line: index + 1, col: 14, pos: index * 10 })) }] });
}

function evidenceText(added: readonly string[], removed: readonly string[] = []): string {
  return `${JSON.stringify(
    {
      schemaVersion: 1,
      rawDiff: { added, removed, profileExpanded: [], profileShrunk: [] },
      registryDiff: { migrations: [] },
      rawVsRegistry: { new: [], stale: [], unclassified: [] },
    },
    null,
    2,
  )}\n`;
}

interface ReFreezeCase {
  readonly root: string;
  readonly replayDir: string;
  readonly base: string;
}

function censusChange(baseRef: string, added: readonly string[], evidenceDigest: string, removed: readonly string[] = []): unknown {
  return {
    ticket: "pi-workflow-simulator#98",
    baseRef,
    rawDigests: {
      old: { default: sha256("old-default"), production: sha256("old-production") },
      new: { default: sha256("new-default"), production: sha256("new-production") },
    },
    reviewedAdditions: added,
    reviewedRemovals: removed,
    migrations: [],
    evidence: [{ path: EVIDENCE, sha256: evidenceDigest }],
    owner: "project-owner",
    reason: "census input correction (fixture): the production graph now measures a module the old input could not see",
    reviewTrigger: "re-audit when tsconfig/knip.json or the profile commands change",
  };
}

/** Base ledger = one actionable identity; the change adds `ADDED` under a signed re-freeze. */
function reviewedReFreeze(name: string): ReFreezeCase {
  const root = workspace(SANDBOX, name);
  writeProject(root);
  const replayDir = writeReplay(root, { default: rawReport(["gadget", "spring"]), production: rawReport([]) });
  const baseRecords = [baselineLine(OLD, { profiles: ["default"] })];
  writeRegistry(root, { shardLines: { "baseline/01-core.jsonl": baseRecords }, manifestPatch: { baselinePopulation: populationOf(baseRecords) } });
  const base = pinAnchor(root, "fixture: the base ledger");

  const evidence = evidenceText([ADDED]);
  writeText(root, EVIDENCE, evidence);
  const headRecords = [...baseRecords, baselineLine(ADDED, { profiles: ["default"] })];
  writeRegistry(root, {
    shardLines: { "baseline/01-core.jsonl": headRecords },
    manifestPatch: { baselinePopulation: populationOf(headRecords), censusChange: censusChange(base, [ADDED], sha256(evidence)) },
    anchor: false,
  });
  commitAll(root, "fixture: the reviewed re-freeze");
  return { root, replayDir, base };
}

/** Rewrite the manifest in place, as a reviewer's edit of the signed record would. */
function patchManifest(root: string, patch: (manifest: Record<string, unknown>) => void): void {
  const file = join(root, "config/export-surface/manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  patch(manifest);
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

function run(caseValue: ReFreezeCase) {
  return runEntry({
    root: caseValue.root,
    reportPath: join(caseValue.root, "report.json"),
    extraArgs: ["--replay", caseValue.replayDir, "--knip-version", "6.44.2"],
  });
}

test("a signed re-freeze lets exactly the reviewed addition through, and the report still shows it", () => {
  const caseValue = reviewedReFreeze("signed");
  const result = run(caseValue);
  const report = expectReport(result);

  assert.deepEqual(codes(report), [], "a reviewed census change is a clean pass, not an exception to the ratchet");
  assert.equal(result.status, 0);
  assert.equal(report.registry.baseline?.anchor.status, "ok");
  assert.equal(report.registry.baseline?.anchor.ref, caseValue.base);
  assert.deepEqual(report.registry.baseline?.anchor.added, [ADDED], "the addition stays visible in the report; only the diagnostic is suppressed");
  assert.equal(report.diff.status, "applied");
  assert.equal(report.summary.actionable, 2, "both frozen identities are still actionable debt");
  assert.equal(report.summary.diagnosticsTotal, 0);
});

test("T1: an identity dropped from the reviewed additions is reported as mutation again", () => {
  const caseValue = reviewedReFreeze("t1-dropped-addition");
  // A reviewer removes the identity from the signature *and* from the evidence, so the two
  // records still agree: nothing hides behind an inconsistency, the ratchet alone must fire.
  const evidence = evidenceText([]);
  writeText(caseValue.root, EVIDENCE, evidence);
  patchManifest(caseValue.root, (manifest) => {
    const change = manifest.censusChange as Record<string, unknown>;
    change.reviewedAdditions = [];
    change.evidence = [{ path: EVIDENCE, sha256: sha256(evidence) }];
  });

  const report = expectReport(run(caseValue));
  const named = diagnosticsFor(report, "BASELINE_MUTATED");
  assert.deepEqual(codes(report), ["BASELINE_MUTATED"], "the signature is not a whitelist: withdrawing a name re-arms the ratchet");
  assert.equal(named.length, 1);
  assert.equal(named[0]?.identity, ADDED, "the diagnostic names the identity that lost its review");
});

test("T2: a reviewed addition that names an identity outside the measured delta is refused", () => {
  const caseValue = reviewedReFreeze("t2-manifest-only");
  patchManifest(caseValue.root, (manifest) => {
    const change = manifest.censusChange as Record<string, unknown>;
    change.reviewedAdditions = [ADDED, GHOST];
  });

  const report = expectReport(run(caseValue));
  const inconsistent = diagnosticsFor(report, "CENSUS_CHANGE_INCONSISTENT");
  assert.ok(codes(report).includes("CENSUS_CHANGE_INCONSISTENT"), `expected a named inconsistency, got ${codes(report).join(",")}`);
  assert.ok(
    inconsistent.some((item) => item.identity === GHOST),
    "the mismatch between the signature and its evidence must name the identity that does not exist",
  );
});

test("T2b: a signature and evidence that agree on an identity outside the delta are still refused", () => {
  const caseValue = reviewedReFreeze("t2b-agreed-ghost");
  const evidence = evidenceText([ADDED, GHOST]);
  writeText(caseValue.root, EVIDENCE, evidence);
  patchManifest(caseValue.root, (manifest) => {
    const change = manifest.censusChange as Record<string, unknown>;
    change.reviewedAdditions = [ADDED, GHOST];
    change.evidence = [{ path: EVIDENCE, sha256: sha256(evidence) }];
  });

  const report = expectReport(run(caseValue));
  const inconsistent = diagnosticsFor(report, "CENSUS_CHANGE_INCONSISTENT");
  assert.deepEqual(codes(report), ["CENSUS_CHANGE_INCONSISTENT"], "agreement between the two records is not enough: the delta itself must contain the identity");
  assert.equal(inconsistent.length, 1);
  assert.equal(inconsistent[0]?.identity, GHOST);
});

test("T3: editing the evidence file without re-signing its digest is a named refusal", () => {
  const caseValue = reviewedReFreeze("t3-evidence-drift");
  writeText(caseValue.root, EVIDENCE, evidenceText([ADDED, GHOST]));

  const report = expectReport(run(caseValue));
  const evidenceDiagnostics = diagnosticsFor(report, "CENSUS_CHANGE_EVIDENCE_CHANGED");
  assert.ok(codes(report).includes("CENSUS_CHANGE_EVIDENCE_CHANGED"), `expected the evidence digest to be checked, got ${codes(report).join(",")}`);
  assert.equal(evidenceDiagnostics.length, 1);
  assert.equal(evidenceDiagnostics[0]?.file, EVIDENCE, "the diagnostic names the file whose bytes moved");
});

test("T4: ordinary growth without a signature is still mutation, so the ratchet was not weakened", () => {
  const caseValue = reviewedReFreeze("t4-unsigned-growth");
  patchManifest(caseValue.root, (manifest) => {
    delete manifest.censusChange;
  });

  const report = expectReport(run(caseValue));
  const named = diagnosticsFor(report, "BASELINE_MUTATED");
  assert.deepEqual(codes(report), ["BASELINE_MUTATED"]);
  assert.equal(named.length, 1);
  assert.equal(named[0]?.identity, ADDED, "an unsigned addition is new debt, exactly as before the mechanism existed");
});

test("T5: the re-frozen state is a clean pass and two runs agree", () => {
  const caseValue = reviewedReFreeze("t5-repeat");
  const first = expectReport(run(caseValue));
  const second = expectReport(run(caseValue));
  assert.deepEqual(codes(first), []);
  assert.deepEqual(codes(second), []);
  assert.deepEqual(second.summary, first.summary);
  assert.deepEqual(second.census.findings.map((finding) => finding.identity), first.census.findings.map((finding) => finding.identity));
});

test("T6: once the re-freeze has landed the signature is history, not a standing delta claim", () => {
  const caseValue = reviewedReFreeze("t6-landed");
  // The next change is anchored at the re-freeze commit itself: its additions are now frozen
  // records, so the signed delta is empty. The signature must not demand that they still be
  // "growth", or every later commit would be refused for a re-freeze that already happened.
  setOriginMain(caseValue.root, revParse(caseValue.root, "HEAD"));
  const report = expectReport(run(caseValue));
  assert.deepEqual(codes(report), [], "a landed re-freeze is a clean pass under a later anchor");
  assert.deepEqual(report.registry.baseline?.anchor.added, [], "the delta is empty once the re-freeze is the base");
});

test("the signature itself is schema-checked: unknown keys and duplicate identities are refused", () => {
  const unknownKey = reviewedReFreeze("schema-unknown-key");
  patchManifest(unknownKey.root, (manifest) => {
    (manifest.censusChange as Record<string, unknown>).waiver = "anything";
  });
  const unknownReport = expectReport(run(unknownKey));
  assert.ok(codes(unknownReport).includes("REGISTRY_SCHEMA_INVALID"), `expected a schema refusal, got ${codes(unknownReport).join(",")}`);

  const duplicate = reviewedReFreeze("schema-duplicate");
  patchManifest(duplicate.root, (manifest) => {
    const change = manifest.censusChange as Record<string, unknown>;
    change.reviewedAdditions = [ADDED, ADDED];
  });
  const duplicateReport = expectReport(run(duplicate));
  assert.ok(codes(duplicateReport).includes("REGISTRY_SCHEMA_INVALID"), `expected a duplicate refusal, got ${codes(duplicateReport).join(",")}`);
});
