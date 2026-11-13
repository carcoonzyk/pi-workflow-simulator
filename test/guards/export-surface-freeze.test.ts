import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  PROFILES,
  REPO_ROOT,
  cleanup,
  codes,
  diagnosticsFor,
  expectReport,
  makeSandboxRoot,
  runEntry,
  workspace,
  writeProject,
  writeReplay,
} from "../fixtures/export-surface/harness.ts";
import { contractEntry, writeRegistry } from "../fixtures/export-surface/ledger.ts";

/**
 * Production-shape control for the frozen ledger (pi-workflow-simulator#92).
 *
 * The other guard files prove the kernel's teeth on authored ledgers. This file is the
 * opposite direction: it runs the **public entry** against **this repository** with the
 * **real** `config/export-surface` ledger and the real local knip, so "the freeze is
 * complete and the gate is clean" is measured against the bytes that ship, not against
 * a fixture that agrees with itself.
 *
 * Population numbers are deliberately *not* pinned here: the ledger is the freeze, and
 * a later cleanup wave legitimately shrinks it. What is pinned is the relationship -
 * every finding is classified exactly once, every baseline line still matches a live
 * finding with exactly the reviewed profiles, and no category is left unowned.
 */
const SANDBOX = makeSandboxRoot("export-surface-freeze");
after(() => cleanup(SANDBOX));

const REGISTRY = join(REPO_ROOT, "config", "export-surface");
const VENDOR_PREFIX = "src/vendor/pi-subagents/";

interface FrozenRecord {
  readonly identity: string;
  readonly classification: string;
  readonly profiles: readonly string[];
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(REGISTRY, file), "utf8")) as T;
}

function baselineRecords(): FrozenRecord[] {
  const manifest = readJson<{ baselineShards: readonly string[] }>("manifest.json");
  const records: FrozenRecord[] = [];
  for (const shard of manifest.baselineShards) {
    // A shard the manifest declares but the tree lacks is a named refusal, not a raw
    // ENOENT from a helper: the failure has to say which shard vanished.
    const file = join(REGISTRY, shard);
    assert.ok(existsSync(file), `the manifest declares a shard that is not on disk: ${shard}`);
    const text = readFileSync(file, "utf8");
    for (const line of text.split("\n")) {
      if (line.trim().length === 0) continue;
      records.push(JSON.parse(line) as FrozenRecord);
    }
  }
  return records;
}

/**
 * Identities that a reanchor claim moves. A claim is the ledger's way of saying "this
 * record now lives under another name"; the file keeps the old line, so the profile
 * check below must skip claimed sources rather than force every legal move to break the
 * freeze. The claim itself is validated by the guard (REANCHOR_* codes) and by the
 * one-to-one shape check in the ledger guard.
 */
function reanchorSources(): Set<string> {
  const file = join(REGISTRY, "reanchors.jsonl");
  if (!existsSync(file)) return new Set();
  const claims = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as { from: string });
  return new Set(claims.map((claim) => claim.from));
}

/** Every diagnostic rendered as one comparable token; identity is what a reader needs. */
function offenders(report: { diagnostics: readonly { code: string; identity?: string; where?: string; input?: string }[] }): string[] {
  return report.diagnostics.map((item) => `${item.code}:${item.identity ?? item.where ?? item.input ?? ""}`);
}

test("the frozen ledger classifies the live census of this commit as clean", () => {
  const run = runEntry({ root: REPO_ROOT, reportPath: join(SANDBOX, "clean.json") });
  const report = expectReport(run);

  assert.deepEqual(offenders(report), [], "no diagnostic may survive the freeze");
  assert.deepEqual(codes(report), [], "no error code may survive the freeze");
  assert.equal(run.status, 0, "the frozen ledger must pass the public entry");
  assert.equal(report.census.source, "live", "this control must measure the real repository, not a replay");
  assert.equal(report.census.knipVersion, "6.44.2");
  assert.equal(report.diff.status, "applied", `the classification must run: ${report.diff.reason}`);
  assert.equal(report.registry.ok, true);
  assert.equal(report.fingerprint.ok, true);

  for (const profile of PROFILES) {
    assert.equal(report.census.runs[profile]?.status, "measured", `${profile} must be measured, never short-circuited`);
    assert.equal(report.census.runs[profile]?.source, "live");
  }

  // Derived census reconciliation (never a historical number): one classification per
  // finding, and the categories add up to the population the two profiles produced.
  const findings = report.census.findings;
  assert.equal(report.summary.newFindings, 0);
  assert.equal(report.summary.newProfile, 0);
  assert.equal(report.summary.contractExpansion, 0);
  assert.equal(report.summary.unclassified, 0);
  assert.equal(report.summary.actionable, report.registry.counts.baseline);
  const vendor = findings.filter((finding) => finding.classification === "vendor-parity").length;
  const publicContract = report.registry.counts.publicContract ?? -1;
  const exceptions = report.registry.counts.exceptions ?? -1;
  // Exceptions are a legal category (ADR #89 section 2), so the legal total must include
  // them; otherwise a correctly audited dynamic entry makes this control fail while the
  // entry itself stays green, which is a guard defect rather than a finding.
  assert.equal(report.summary.legal, publicContract + vendor + exceptions);
  assert.equal(
    report.summary.actionable + report.summary.legal,
    findings.length,
    "every finding carries exactly one category; an unclassified finding would be a silent bypass",
  );
  assert.equal(report.registry.shards.declared.length, report.registry.shards.visited.length);
  assert.deepEqual(report.registry.shards.declared, report.registry.shards.visited);
  // Quantity neutrality, not "zero moves": a legal reanchor moves one record, so the
  // ledger may only report the same size before and after.
  assert.equal(report.registry.reanchor?.baselineBefore, report.registry.counts.baseline);
  assert.equal(report.registry.reanchor?.baselineAfter, report.registry.counts.baseline);

  // The freeze signs the actionable population: an unsigned baseline has no upper bound, so
  // appending a brand-new debt line would be indistinguishable from frozen debt (#89 §4).
  const signature = report.registry.baseline?.signed;
  assert.ok(signature !== undefined && signature !== null, "the manifest must sign the actionable baseline population");
  assert.equal(signature?.count, report.registry.counts.baseline);
  const anchor = report.registry.baseline?.anchor;
  assert.ok(anchor !== undefined, "the report must state whether the baseline was compared with its committed copy");
  assert.ok(["ok", "bootstrap", "unavailable"].includes(anchor?.status ?? ""), `unexpected baseline anchor status: ${anchor?.status ?? "missing"}`);
  assert.deepEqual(anchor?.added, [], "no identity may be added to the frozen baseline without a reviewed re-sign");
  if (existsSync(join(REPO_ROOT, ".git"))) {
    assert.equal(anchor?.status, "ok", "in a git checkout the frozen baseline must be anchored to its committed copy");
  }
});

test("every baseline line still matches a live finding with exactly the reviewed profiles", () => {
  const report = expectReport(runEntry({ root: REPO_ROOT, reportPath: join(SANDBOX, "profiles.json") }));
  const byIdentity = new Map(report.census.findings.map((finding) => [finding.identity, finding]));
  const records = baselineRecords();
  // #95 fix round 1 (review B3): the ticket's terminal state is an *empty* ledger, so a
  // "must not be empty" assertion pointed this guard at the opposite of its target - it made
  // the double zero unreachable. Non-vacuity moves to the measurement and to the one-to-one
  // accounting: the census must have measured a population, and every actionable finding must
  // own exactly one frozen line. An empty ledger over a dirty census is not silent either -
  // the clean-pass test above fails on NEW_FINDING.
  assert.ok(
    report.census.findings.length > 0,
    "the census must measure a non-empty population; an empty measurement cannot prove an empty ledger",
  );
  assert.equal(report.summary.actionable, records.length, "the frozen lines and the actionable findings must be the same population");
  // The double zero itself (#95 fix round 1, review N8): an empty ledger and a zero actionable
  // count are one state, not two independent numbers. Red if either half drifts - a ledger
  // emptied ahead of the cleanup, or a count zeroed while lines remain.
  assert.equal(
    records.length === 0,
    report.summary.actionable === 0,
    "an empty actionable baseline and a zero actionable count must be the same terminal state",
  );
  const claimed = reanchorSources();

  const drifted = records
    .map((record) => {
      if (claimed.has(record.identity)) return null;
      const finding = byIdentity.get(record.identity);
      if (finding === undefined) return `${record.identity}: not reported any more (STALE_BASELINE)`;
      const declared = [...record.profiles].sort();
      const observed = [...finding.profiles].sort();
      if (declared.join(",") !== observed.join(",")) {
        return `${record.identity}: declared ${declared.join("+")} but observed ${observed.join("+")}`;
      }
      return null;
    })
    .filter((item): item is string => item !== null);

  assert.deepEqual(drifted, [], "a record must declare exactly the profiles the census observed");
});

test("two consecutive live runs of the public entry agree on the whole population", () => {
  const firstRun = runEntry({ root: REPO_ROOT, reportPath: join(SANDBOX, "repeat-1.json") });
  const secondRun = runEntry({ root: REPO_ROOT, reportPath: join(SANDBOX, "repeat-2.json") });
  const first = expectReport(firstRun);
  const second = expectReport(secondRun);

  for (const profile of PROFILES) {
    assert.equal(second.census.runs[profile]?.findingsSha256, first.census.runs[profile]?.findingsSha256, `${profile} population digest drifted`);
  }
  assert.deepEqual(
    second.census.findings.map((finding) => `${finding.identity}#${finding.profiles.join("+")}`),
    first.census.findings.map((finding) => `${finding.identity}#${finding.profiles.join("+")}`),
  );
  assert.deepEqual(offenders(second), offenders(first));
  assert.deepEqual(second.summary, first.summary);
  assert.equal(firstRun.status, 0, "the repeat control must compare a clean measurement, not two identical failures");
});

test("the audit shards name their own contents: declared, on disk, and one record per line", () => {
  const manifest = readJson<{ baselineShards: readonly string[] }>("manifest.json");
  const onDisk = readdirSync(join(REGISTRY, "baseline"))
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => `baseline/${name}`)
    .sort();
  assert.deepEqual([...manifest.baselineShards].sort(), onDisk, "the manifest declares the whole shard set, both directions");

  for (const shard of manifest.baselineShards) {
    const lines = readFileSync(join(REGISTRY, shard), "utf8").split("\n").filter((line) => line.trim().length > 0);
    assert.ok(lines.length <= 300, `${shard}: ${lines.length} lines exceeds the review size discipline`);
    for (const line of lines) {
      const record = JSON.parse(line) as Record<string, unknown>;
      assert.equal(record.classification, "actionable", `${shard}: a baseline line is not actionable debt`);
      assert.equal(typeof record.identity, "string");
      assert.equal(typeof record.owner, "string");
      assert.equal(typeof record.reason, "string");
    }
  }
});

test("vendor parity is derived from the ADR boundary and does not swallow authored glue", () => {
  const manifest = readJson<{ vendorParity: readonly { modulePrefix: string; evidence: readonly string[]; reviewTrigger: string }[] }>("manifest.json");
  assert.equal(manifest.vendorParity.length, 1, "one derivation rule, not a hand-maintained identity list");
  const [parity] = manifest.vendorParity;
  assert.equal(parity?.modulePrefix, VENDOR_PREFIX);
  assert.ok(parity.reviewTrigger.trim().length > 0);
  assert.ok(
    parity.evidence.some((item) => item.includes("ADR-001")),
    "the prefix must cite the ADR that bounds the vendored tree",
  );

  const records = baselineRecords();
  const underVendor = records.filter((record) => record.identity.includes(`:${VENDOR_PREFIX}`));
  assert.deepEqual(underVendor, [], "a vendored identity must be classified by parity, never frozen as debt");
  // Authored glue under src/vendor/ is debt, not vendored parity: ADR-001 decision 3 bounds the
  // authored tree to `src/vendor/pi-subagents/**`, and the manifest's parity prefix is that tree
  // only. The #93 D2 wave removed the three unused glue exports (VENDOR_MANIFEST_DIR,
  // VENDOR_TREE_DIR, VendorEntryRole), so what stays frozen is the *named* survivor set.
  // Pinning names, not a count: `length === 3` would accept swapping one glue identity for
  // another, which is the laundering this guard exists to stop.
  const manifestGlue = records
    .map((record) => record.identity)
    .filter((identity) => identity.startsWith("exports:src/vendor/manifest.ts#") || identity.startsWith("types:src/vendor/manifest.ts#"))
    .sort();
  assert.deepEqual(
    manifestGlue,
    [
      "exports:src/vendor/manifest.ts#assertVendorManifestComplete",
      "exports:src/vendor/manifest.ts#parseVendorManifestEntry",
      "exports:src/vendor/manifest.ts#vendorRoot",
    ],
    "authored glue inside src/vendor/ is debt, not vendored parity; the frozen survivors are named, not counted",
  );
});

test("an empty actionable baseline is the legal terminal state, and it is not a loophole", () => {
  // #95 fix round 1 (review B3 / N8): the ticket's acceptance is actionable = 0 *with* an
  // empty ledger, so the guard must be able to pass on that shape - and must still refuse it
  // when the zero is manufactured. Both directions run through the same public entry here: an
  // empty, signed ledger whose only finding is audited contract evidence passes with rc=0,
  // and the same ledger plus one unaudited export fails by naming that identity.
  const root = workspace(SANDBOX, "terminal-empty");
  writeProject(root);
  const CONTRACT = "exports:src/contracts/preflight.ts#PREFLIGHT_CONTRACT_VERSION";
  const contractOnly = JSON.stringify({
    issues: [{ file: "src/contracts/preflight.ts", exports: [{ name: "PREFLIGHT_CONTRACT_VERSION", line: 1, col: 14, pos: 10 }] }],
  });
  const emptyCensus = JSON.stringify({ issues: [] });
  const replayDir = writeReplay(root, { default: contractOnly, production: emptyCensus });
  writeRegistry(root, {
    contractEntries: [contractEntry(CONTRACT, { evidence: ["package.json#exports[./contracts]", "src/contracts/index.ts:3"] })],
    shardLines: { "baseline/01-core.jsonl": [] },
  });

  const clean = runEntry({ root, reportPath: join(root, "clean.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const cleanReport = expectReport(clean);
  assert.deepEqual(codes(cleanReport), [], "an empty, signed ledger with only audited contract findings must pass");
  assert.equal(clean.status, 0);
  assert.equal(cleanReport.summary.actionable, 0);
  assert.equal(cleanReport.registry.counts.baseline, 0);
  assert.equal(cleanReport.summary.legal, 1);
  assert.equal(cleanReport.summary.findingsTotal, 1);

  const withStray = JSON.stringify({
    issues: [
      { file: "src/contracts/preflight.ts", exports: [{ name: "PREFLIGHT_CONTRACT_VERSION", line: 1, col: 14, pos: 10 }] },
      { file: "src/agents/digest.ts", exports: [{ name: "canonicalAgentDigestInput", line: 2, col: 14, pos: 40 }] },
    ],
  });
  const strayReplay = writeReplay(root, { default: withStray, production: emptyCensus });
  const dirty = runEntry({ root, reportPath: join(root, "dirty.json"), extraArgs: ["--replay", strayReplay, "--knip-version", "6.44.2"] });
  const dirtyReport = expectReport(dirty);
  assert.equal(dirty.status, 1, "the empty ledger must not absorb an unaudited export");
  const named = diagnosticsFor(dirtyReport, "NEW_FINDING");
  assert.equal(named.length, 1);
  assert.equal(named[0]?.identity, "exports:src/agents/digest.ts#canonicalAgentDigestInput");
  assert.equal(dirtyReport.summary.actionable, 0, "an empty ledger never turns a finding into debt");
});
