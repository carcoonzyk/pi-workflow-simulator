import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

import { REPO_ROOT, sha256 } from "../fixtures/export-surface/harness.ts";

/**
 * Ledger-shape guards for the frozen registry (pi-workflow-simulator#92).
 *
 * These read the committed registry as **data** instead of asking the loader whether
 * the loader is happy, so "one identity, one category", "the contract evidence is real"
 * and "the manifest binds the census inputs" are checkable even if the loader itself
 * regressed. The live census comparison (stale actionables, new findings) stays in
 * `export-surface-freeze.test.ts`, which runs the real knip.
 */
const REGISTRY = join(REPO_ROOT, "config", "export-surface");

interface Record_ {
  readonly identity: string;
  readonly classification?: string;
  readonly owner?: string;
  readonly reason?: string;
  readonly profiles?: readonly string[];
  readonly evidence?: readonly string[];
  readonly reviewTrigger?: string;
}

interface Manifest {
  readonly schemaVersion: number;
  readonly knipVersion: string;
  readonly issueKinds: readonly string[];
  readonly profiles: readonly string[];
  readonly commandFingerprint: string;
  readonly inputs: Readonly<Record<string, string>>;
  readonly baselineShards: readonly string[];
  readonly vendorParity: readonly { modulePrefix: string; evidence: readonly string[]; reviewTrigger: string }[];
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(REGISTRY, file), "utf8")) as T;
}

function baselineRecords(): Record_[] {
  const manifest = readJson<Manifest>("manifest.json");
  const records: Record_[] = [];
  for (const shard of manifest.baselineShards) {
    for (const line of readFileSync(join(REGISTRY, shard), "utf8").split("\n")) {
      if (line.trim().length === 0) continue;
      records.push(JSON.parse(line) as Record_);
    }
  }
  return records;
}

function duplicatesOf(identities: readonly string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const identity of identities) {
    if (seen.has(identity)) duplicates.add(identity);
    seen.add(identity);
  }
  return [...duplicates].sort();
}

test("one identity carries exactly one classification in the whole ledger", () => {
  const contract = readJson<{ entries: Record_[] }>("public-contract.json").entries;
  const exceptions = readJson<{ entries: Record_[] }>("exceptions.json").entries;
  const baseline = baselineRecords();

  assert.equal(duplicatesOf(baseline.map((record) => record.identity)).length, 0, "a baseline line is declared twice");
  const all = [...contract.map((entry) => entry.identity), ...exceptions.map((entry) => entry.identity), ...baseline.map((record) => record.identity)];
  assert.deepEqual(duplicatesOf(all), [], "an identity is classified in more than one category");
  assert.ok(contract.length > 0 && baseline.length > 0, "the freeze must declare both legal contract entries and actionable debt");
});

test("every public-contract entry is reachable through the published chain, with evidence", () => {
  const contract = readJson<{ entries: Record_[] }>("public-contract.json").entries;
  const barrel = readFileSync(join(REPO_ROOT, "src", "contracts", "index.ts"), "utf8");

  const problems: string[] = [];
  for (const entry of contract) {
    const module = entry.identity.slice(entry.identity.indexOf(":") + 1, entry.identity.indexOf("#"));
    const evidence = entry.evidence ?? [];
    if (evidence.length < 2) problems.push(`${entry.identity}: needs contract evidence, not just an address`);
    if (!evidence.some((item) => item.includes("package.json#exports"))) problems.push(`${entry.identity}: evidence does not cite the published exports map`);
    if (!evidence.some((item) => item.includes("src/contracts/index.ts:") || item.includes("src/index.ts:"))) {
      problems.push(`${entry.identity}: evidence does not cite the barrel line that publishes it`);
    }
    if (module !== "src/index.ts") {
      const exported = barrel.includes(`export * from "./${basename(module, ".ts")}.ts";`);
      if (!exported) problems.push(`${entry.identity}: ${module} is not re-exported by src/contracts/index.ts`);
    }
    if (typeof entry.reviewTrigger !== "string" || entry.reviewTrigger.trim().length === 0) problems.push(`${entry.identity}: no review trigger`);
  }
  assert.deepEqual(problems, [], "a contract entry must be published, not merely located in contracts/");
});

test("the manifest binds every census input and the digests still describe this tree", () => {
  const manifest = readJson<Manifest>("manifest.json");
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.knipVersion, "6.44.2", "the exact local knip version is part of the freeze");
  assert.deepEqual(manifest.issueKinds, ["exports", "types", "nsExports", "nsTypes"]);
  assert.deepEqual([...manifest.profiles].sort(), ["default", "production"]);
  assert.match(manifest.commandFingerprint, /^[0-9a-f]{64}$/u);

  const required = ["package.json", "package-lock.json", "knip.json", "tsconfig.json", "tsconfig.build.json", "tsconfig.strict.json"];
  const bound = Object.keys(manifest.inputs).sort();
  assert.deepEqual(required.filter((file) => !bound.includes(file)), [], "a census input is not bound by the manifest");

  const drifted = bound
    .map((file) => {
      const actual = sha256(readFileSync(join(REPO_ROOT, file), "utf8"));
      return manifest.inputs[file] === actual ? null : `${file}: manifest ${manifest.inputs[file] ?? "?"} != tree ${actual}`;
    })
    .filter((item): item is string => item !== null);
  assert.deepEqual(drifted, [], "the ledger describes a population this tree no longer produces");
});

test("the frozen ledger holds no exception, no unclassified record and no laundered reanchor", () => {
  const exceptions = readJson<{ entries: Record_[] }>("exceptions.json").entries;
  const baseline = baselineRecords();
  assert.deepEqual(exceptions.map((entry) => entry.identity), [], "no dynamic entry or fixture finding exists in this population");

  const unclassified = baseline.filter((record) => record.classification !== "actionable").map((record) => record.identity);
  assert.deepEqual(unclassified, [], "actionable=0 cannot be reached by relabelling a record");
  const incomplete = baseline.filter((record) => !record.owner || !record.reason || (record.profiles ?? []).length === 0).map((record) => record.identity);
  assert.deepEqual(incomplete, [], "every frozen finding needs an owner, a reason and the profile(s) it was reviewed in");

  const reanchors = join(REGISTRY, "reanchors.jsonl");
  assert.equal(existsSync(reanchors), true, "the ledger declares the reanchor file even when it is empty");
  const claims = readFileSync(reanchors, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as { readonly from: string; readonly to: string });
  // This freeze performs no move. The mechanism must stay usable (ADR #89 section 4), so
  // rather than demanding an empty file forever, the shape of any claim is pinned: one
  // source, one target, source frozen, target not already frozen.
  assert.deepEqual(duplicatesOf(claims.map((claim) => claim.from)), [], "one identity may only be reanchored once");
  assert.deepEqual(duplicatesOf(claims.map((claim) => claim.to)), [], "one target may only receive one claim");
  const frozen = new Set(baseline.map((record) => record.identity));
  assert.deepEqual(claims.map((claim) => claim.from).filter((identity) => !frozen.has(identity)), [], "a claim must move a frozen record");
  assert.deepEqual(claims.map((claim) => claim.to).filter((identity) => frozen.has(identity)), [], "a claim target must not already be frozen debt");
});

test("fixture and scaffold debts are frozen as debt instead of being excused as fixtures", () => {
  const baseline = new Set(baselineRecords().map((record) => record.identity));
  const scaffoldDebt = [
    "exports:docs/incidents/entries/shared.ts#R8_UNBOUNDED_TARGET",
    "exports:docs/incidents/regenerate.ts#ALL_LEGS",
    "exports:test/predicates/purity.test.ts#violationsIn",
    "exports:test/scenarios/errors/definition.ts#errorResults",
    "exports:test/scenarios/outcomes/definition.ts#OUTCOME_ARGS",
    "exports:test/scenarios/outcomes/definition.ts#OUTCOME_TARGET_OUTPUT",
    "types:scripts/merge-delta-summary.ts#MergeDeltaVerdict",
    "types:test/scenarios/unsupported/definition.ts#ExpectedCapability",
  ];
  const missing = scaffoldDebt.filter((identity) => !baseline.has(identity));
  assert.deepEqual(missing, [], "a non-shipped dead export is still debt; it must not be exempted as a fixture");

  const shards = readJson<Manifest>("manifest.json").baselineShards;
  const scaffoldShard = shards.filter((shard) => shard.includes("scaffold"));
  assert.equal(scaffoldShard.length, 1, "the non-src population is one named shard, not scattered");
  const shardName = scaffoldShard[0] ?? "";
  const scaffoldIdentities = new Set(
    readFileSync(join(REGISTRY, shardName), "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => (JSON.parse(line) as Record_).identity),
  );
  const nonSrc = new Set(
    baselineRecords()
      .filter((record) => !record.identity.slice(record.identity.indexOf(":") + 1).startsWith("src/"))
      .map((record) => record.identity),
  );
  assert.deepEqual([...scaffoldIdentities].filter((identity) => !nonSrc.has(identity)), [], `${shardName} must only hold non-src debt`);
  assert.deepEqual([...nonSrc].filter((identity) => !scaffoldIdentities.has(identity)), [], `${shardName} must hold every non-src identity`);
  assert.deepEqual(readdirSync(join(REGISTRY, "baseline")).filter((name) => !shards.includes(`baseline/${name}`)), []);
});
