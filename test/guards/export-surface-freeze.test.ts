import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  PROFILES,
  REPO_ROOT,
  cleanup,
  codes,
  expectReport,
  makeSandboxRoot,
  runEntry,
} from "../fixtures/export-surface/harness.ts";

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
/**
 * The public tree's pre-release census baseline anchor (pi-workflow-simulator#157).
 *
 * CI exports `PWS_EXPORT_BASELINE_REF` from the real base commit. A generated public
 * tree has no prior public commit, so the release generator records the ledger as it
 * stood before the public census re-sign on `refs/anchors/pre-release`; local runs anchor
 * at that pre-change commit rather than comparing the ledger with itself (#97).
 */
const ANCHOR_REF = "refs/anchors/pre-release";
const ANCHOR_ENV: Readonly<Record<string, string>> =
  process.env["PWS_EXPORT_BASELINE_REF"] === undefined ? { PWS_EXPORT_BASELINE_REF: ANCHOR_REF } : {};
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
  const run = runEntry({ root: REPO_ROOT, env: ANCHOR_ENV, reportPath: join(SANDBOX, "clean.json") });
  const report = expectReport(run);

  assert.deepEqual(offenders(report), [], "no diagnostic may survive the freeze");
  assert.deepEqual(codes(report), [], "no error code may survive the freeze");
  assert.equal(run.status, 0, "the frozen ledger must pass the public entry");
  assert.equal(report.census.source, "live", "this control must measure the real repository, not a replay");
  assert.equal(report.census.knipVersion, "6.44.2");
  assert.equal(report.diff.status, "applied", `the classification must run: ${report.diff.reason}`);
  assert.equal(report.registry.ok, true);
  assert.equal(report.fingerprint.ok, true);
  // The live tree's terminal state (pi-workflow-simulator#95, last wave). These are the
  // only assertions in the suite that name *this repository's* population rather than a
  // mechanism: a stray identity cannot hide behind "classified somewhere".
  assert.equal(report.summary.unclassified, 0, "an identity the census cannot place is not a zero, it is an unread result");
  assert.equal(report.summary.newFindings, 0, "an identity outside the ledger is new debt, never a rounding error");
  assert.equal(report.summary.newProfile, 0, "a default-only finding spreading into production is new debt too");
  assert.equal(report.summary.contractExpansion, 0, "an unaudited export on the published surface is a contract change, not cleanup");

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
    report.summary.actionable + report.summary.legal + report.summary.cascade,
    findings.length,
    "every finding carries exactly one category (legal, actionable or the frozen production cascade); a finding that fits none would be a silent bypass",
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
  // #98: a reviewed census re-freeze is the one legal growth path, so the guarantee is no
  // longer "nothing was added" but "nothing was added without a signed name". The anchor
  // still reports every addition, so a reader sees the delta and can audit it against
  // manifest.censusChange.reviewedAdditions.
  const reviewedAdditions = readJson<{ censusChange?: { reviewedAdditions?: readonly string[] } }>("manifest.json").censusChange?.reviewedAdditions ?? [];
  assert.deepEqual(
    (anchor?.added ?? []).filter((identity) => !reviewedAdditions.includes(identity)),
    [],
    "an identity added to the frozen baseline must be named by manifest.censusChange.reviewedAdditions",
  );
  if (existsSync(join(REPO_ROOT, ".git"))) {
    assert.equal(anchor?.status, "ok", "in a git checkout the frozen baseline must be anchored to its committed copy");
  }
});

/**
 * The terminal state of the #95/#101 chain: actionable = 0 with an empty, signed ledger.
 *
 * #95 handed off two identities (`sha256Hex`, `buildScenarioPack`) as a *scoped* closure
 * and made #101 responsible for the real terminal state. #101 refused the two shortcuts
 * (rooting the two library barrels was measured as +19 entry findings with no compliant
 * path to zero; a global `includeEntryExports=false` hides 23 legal identities and still
 * leaves debt) and classified them by derivation instead: their only consumers are modules
 * the production census itself reports as unused files.
 *
 * This guard is the live-tree terminal assertion, so it names *this* repository's
 * population: any actionable identity at all fails, the cascade population must be exactly
 * the enrolled two, and the legal class must be unchanged (21 contract + 2 exceptions +
 * 55 vendor parity = 78).
 */
const PRODUCTION_CASCADE_IDENTITIES = [
  "exports:src/predicates/digest.ts#sha256Hex",
  "exports:src/scenario/compile/build.ts#buildScenarioPack",
] as const;

test("the live tree is at the terminal state: actionable = 0, an empty signed baseline, and the frozen cascade named exactly", () => {
  const report = expectReport(runEntry({ root: REPO_ROOT, env: ANCHOR_ENV, reportPath: join(SANDBOX, "actionable.json") }));
  const byCategory = (category: string): string[] =>
    report.census.findings.filter((finding) => finding.classification === category).map((finding) => finding.identity).sort();

  assert.deepEqual(byCategory("actionable"), [], "no actionable identity may survive the terminal state");
  assert.equal(report.summary.actionable, 0, "summary.actionable is the acceptance number: zero, not 'zero for now'");
  assert.deepEqual(byCategory("cascade"), [...PRODUCTION_CASCADE_IDENTITIES], "the production cascade is exactly the two audited identities");
  assert.equal(report.summary.cascade, 2, "and the summary counts the same population this test enumerated");
  assert.equal(report.summary.cascadeExpansion, 0, "no unenrolled identity may satisfy the cascade derivation");
  assert.equal(report.summary.unclassified, 0);
  assert.deepEqual(byCategory("unclassified"), []);
  assert.equal(report.registry.counts.baseline, 0, "the actionable baseline is empty");
  assert.equal(report.registry.baseline?.signed?.count, 0, "and signed as empty, so an unsigned line cannot appear later");
  assert.equal(report.registry.counts.publicContract, 21, "the published contract entries are audited, not inferred");
  assert.equal(report.registry.counts.exceptions, 2, "no new exception may be pre-authorised by a cleanup wave");
  assert.equal(report.summary.legal, 78, "legal does not inflate: the cascade is counted apart, never as legal");
});

test("every baseline line still matches a live finding with exactly the reviewed profiles", () => {
  const report = expectReport(runEntry({ root: REPO_ROOT, env: ANCHOR_ENV, reportPath: join(SANDBOX, "profiles.json") }));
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
  // The literal "actionable === 0 with an empty ledger" acceptance is asserted where it can
  // be non-vacuous: test/guards/export-surface-terminal-state.test.ts drives the public entry
  // over an authored empty ledger. Asserting it here as an implication of the line above would
  // be a tautology (review round 1, N6), so this file keeps only the measurement and the
  // one-to-one accounting, and the terminal guard owns the zero.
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
  const firstRun = runEntry({ root: REPO_ROOT, env: ANCHOR_ENV, reportPath: join(SANDBOX, "repeat-1.json") });
  const secondRun = runEntry({ root: REPO_ROOT, env: ANCHOR_ENV, reportPath: join(SANDBOX, "repeat-2.json") });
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
  // only.
  //
  // #93 narrowed VENDOR_MANIFEST_DIR / VENDOR_TREE_DIR / VendorEntryRole, and the #95 vendor wave
  // closed the last three (assertVendorManifestComplete retired as a dead wrapper;
  // parseVendorManifestEntry / vendorRoot narrowed to module scope, with the suite deriving its
  // own root). The named survivor set is therefore **empty** - not a count of zero, which would
  // accept a swap: any authored-glue identity reappearing is a new finding by construction.
  const manifestGlue = records
    .map((record) => record.identity)
    .filter((identity) => identity.startsWith("exports:src/vendor/manifest.ts#") || identity.startsWith("types:src/vendor/manifest.ts#"))
    .sort();
  assert.deepEqual(
    manifestGlue,
    [],
    "authored glue inside src/vendor/ is debt, not vendored parity; the survivor set is empty and named exactly",
  );
});
