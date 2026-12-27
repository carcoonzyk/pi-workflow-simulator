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
  /** Structured, executable runtime evidence (#99); shape-checked, behaviour owned by probe.mjs. */
  readonly runtimeProbe?: unknown;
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
  /** The freeze's own signature over the actionable baseline ("only shrink" needs an upper bound). */
  readonly baselinePopulation?: { readonly count: number; readonly digest: string };
  /** When the baseline is re-reviewed: per-record triggers would be 575 copies of one sentence. */
  readonly baselineReview?: { readonly owner: string; readonly reviewTrigger: string };
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(REGISTRY, file), "utf8")) as T;
}

function baselineRecords(): Record_[] {
  const manifest = readJson<Manifest>("manifest.json");
  const records: Record_[] = [];
  for (const shard of manifest.baselineShards) {
    // Same named refusal as the live control: a vanished shard must be reported with its
    // path, not as a raw ENOENT from a helper.
    const file = join(REGISTRY, shard);
    assert.ok(existsSync(file), `the manifest declares a shard that is not on disk: ${shard}`);
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (line.trim().length === 0) continue;
      records.push(JSON.parse(line) as Record_);
    }
  }
  return records;
}

/**
 * The frozen-population digest, recomputed here from the committed lines instead of
 * importing the guard's implementation: two independent readers of the same formula.
 * Order of the fields is the contract documented next to the production function.
 */
function populationDigest(records: readonly Record_[]): string {
  const lines = records
    .map((record) => [record.identity, record.classification ?? "", [...(record.profiles ?? [])].sort().join("+"), record.owner ?? ""].join("|"))
    .sort();
  return sha256(lines.join("\n"));
}

/**
 * Every export a package.json script reaches through a *string* import. knip cannot see
 * these: the module path lives inside `-e "..."`, so the census reports the export as
 * unused even though the repository's own scripts call it. #87 D3/D4 make them precise
 * exceptions; deriving the sites from package.json keeps that claim data-driven instead of
 * a hand-maintained identity list.
 */
function scriptCallSites(): string[] {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  const sites: string[] = [];
  for (const script of Object.values(pkg.scripts ?? {})) {
    for (const match of script.matchAll(/await import\('\.\/([^']+)'\);\s*\w+\.(\w+)/gu)) {
      const module = match[1] ?? "";
      const symbol = match[2] ?? "";
      if (module.length > 0 && symbol.length > 0) sites.push(`exports:${module}#${symbol}`);
    }
  }
  return [...new Set(sites)];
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
  // #101: the production cascade is a fourth classification of the same namespace, so it
  // joins the one-identity-one-classification rule instead of living beside it.
  const cascade = (readJson<Manifest & { productionCascade?: { entries: Record_[] } }>("manifest.json").productionCascade?.entries ?? []).map(
    (entry) => entry.identity,
  );
  const all = [
    ...contract.map((entry) => entry.identity),
    ...exceptions.map((entry) => entry.identity),
    ...baseline.map((record) => record.identity),
    ...cascade,
  ];
  assert.deepEqual(duplicatesOf(all), [], "an identity is classified in more than one category");
  // #95 fix round 1 (review B3): requiring a non-empty baseline forbade the terminal state
  // this ticket exists to reach. The legal side stays non-vacuous; the debt side is pinned by
  // the signed population instead, so "no lines" must be a *signed* zero, never an unsigned one.
  assert.ok(contract.length > 0, "the freeze must declare the audited legal contract entries");
  const signedPopulation = readJson<Manifest>("manifest.json").baselinePopulation;
  assert.equal(
    baseline.length,
    signedPopulation?.count ?? -1,
    "the ledger must carry exactly the signed number of actionable lines (an empty ledger is a legal terminal state only when it is signed as zero)",
  );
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

test("the frozen ledger holds only complete exceptions, no unclassified record and no laundered reanchor", () => {
  const exceptions = readJson<{ entries: Record_[] }>("exceptions.json").entries;
  const baseline = baselineRecords();
  // An exception ledger is a first-class category (ADR #89 section 2, #87 D4), so it may
  // hold entries; what it may not hold is an incomplete entry that would act as a whitelist.
  // #99: an exception also needs executable runtime evidence. The *consumer-level* proof
  // (probe execution + derived-vs-registered consumer set) is owned by the production guard
  // (scripts/export-surface/probe.mjs, STALE_EXCEPTION_CONSUMER / EXCEPTION_PROBE_FAILED);
  // what is checked here is the data shape, so a stripped ledger cannot look complete.
  const incompleteExceptions = exceptions
    .filter(
      (entry) =>
        !entry.owner ||
        !entry.reason ||
        !entry.reviewTrigger ||
        (entry.evidence ?? []).length === 0 ||
        (entry.profiles ?? []).length === 0 ||
        entry.runtimeProbe === undefined,
    )
    .map((entry) => entry.identity);
  assert.deepEqual(incompleteExceptions, [], "an exception needs owner, reason, evidence, review trigger, profile(s) and a runtimeProbe");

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

test("the frozen baseline is signed, and the signature describes exactly the lines on disk", () => {
  const manifest = readJson<Manifest>("manifest.json");
  const baseline = baselineRecords();
  const signed = manifest.baselinePopulation;
  assert.ok(signed !== undefined, "the manifest must sign the actionable population; without an upper bound a new debt line is indistinguishable from frozen debt");
  assert.equal(signed?.count, baseline.length, "the signed count must equal the frozen line count");
  assert.equal(signed?.digest, populationDigest(baseline), "the signed digest must describe the frozen lines");
  const review = manifest.baselineReview;
  assert.ok(review !== undefined, "the freeze must state when the baseline is re-reviewed");
  assert.ok((review?.reviewTrigger ?? "").trim().length > 0, "the baseline review trigger must not be empty");
});

test("script-level dynamic imports are audited exceptions, never frozen debt", () => {
  const exceptions = readJson<{ entries: Record_[] }>("exceptions.json").entries;
  const declared = new Set(exceptions.map((entry) => entry.identity));
  const debt = baselineRecords();
  const sites = scriptCallSites();
  assert.ok(sites.length > 0, "the repository must actually reach an export through a script-level dynamic import, otherwise this guard is vacuous");

  const problems: string[] = [];
  for (const identity of sites) {
    if (!declared.has(identity)) problems.push(`${identity}: reached by a package.json script but not audited as an exception`);
  }
  // The barrel and the module that declares the symbol are the same runtime contract, and
  // knip reports both, so neither may sit in the debt pool.
  const symbols = new Set(sites.map((identity) => identity.slice(identity.indexOf("#") + 1)));
  for (const record of debt) {
    if (symbols.has(record.identity.slice(record.identity.indexOf("#") + 1))) problems.push(`${record.identity}: runtime entry frozen as actionable debt`);
  }
  assert.deepEqual(problems, [], "a script-level dynamic import is a runtime contract, not dead code");
});

test("fixture and scaffold debts are frozen as debt instead of being excused as fixtures", () => {
  const identities = baselineRecords().map((record) => record.identity);
  // #95 (S4) closed the last two non-src identities at their origin instead of freezing them:
  // `R8_UNBOUNDED_TARGET` was a zero-reference declaration in docs/incidents/entries/shared.ts
  // (no importer, no re-export, no namespace holder) and `regenerate.ts` carried a dead
  // `export { ALL_LEGS }` edge whose every consumer reads `docs/incidents/ledger.ts`.
  //
  // #100 re-opened exactly four of them (the graph `tools/regenerate-evidence.mjs!` reaches),
  // and the #95 docs wave closed all four at their origin: MIGRATED_LEGS now has one reader
  // (`migratedLeg`), DOCS_DIR/renderDocs are module-internal behind `writeDocs`, and DocFile
  // is the private return shape of the renderer. The expected set is therefore **empty** -
  // not a count of zero, which would accept a swap: any non-src identity reappearing is a
  // new finding by construction.
  const scaffoldExpected: readonly string[] = [];
  const nonSrc = identities
    .filter((identity) => !identity.slice(identity.indexOf(":") + 1).startsWith("src/"))
    .sort();
  assert.deepEqual(
    nonSrc,
    scaffoldExpected,
    "the non-src/scaffold population is exactly the four identities the #100 runtime-root correction exposed: a dead non-shipped export is debt, never a fixture exemption",
  );

  const shards = readJson<Manifest>("manifest.json").baselineShards;
  const scaffoldShard = shards.filter((shard) => shard.includes("scaffold"));
  assert.equal(scaffoldShard.length, 1, "the non-src population is one named shard, not scattered");
  const shardName = scaffoldShard[0] ?? "";
  const scaffoldIdentities = readFileSync(join(REGISTRY, shardName), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => (JSON.parse(line) as Record_).identity)
    .sort();
  assert.deepEqual([...scaffoldIdentities].filter((identity) => !nonSrc.includes(identity)), [], `${shardName} must only hold non-src debt`);
  assert.deepEqual([...nonSrc].filter((identity) => !scaffoldIdentities.includes(identity)), [], `${shardName} must hold every non-src identity`);
  assert.deepEqual(scaffoldIdentities, scaffoldExpected, `${shardName} must hold exactly the reviewed non-src identities`);
  assert.deepEqual(readdirSync(join(REGISTRY, "baseline")).filter((name) => !shards.includes(`baseline/${name}`)), []);
});
