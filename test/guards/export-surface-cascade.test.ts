import test, { after } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import {
  cleanup,
  codes,
  diagnosticsFor,
  expectReport,
  makeSandboxRoot,
  runEntry,
  writeProject,
  writeReplay,
  writeText,
  workspace,
} from "../fixtures/export-surface/harness.ts";
import { readText, REPO_ROOT } from "../fixtures/export-surface/harness.ts";
import { writeRegistry } from "../fixtures/export-surface/ledger.ts";

/**
 * The production-cascade class (pi-workflow-simulator#101).
 *
 * The tickets that built this guard would not root `src/dedupe` / `src/lifecycle` as
 * production entries (#100: neither is reachable through package.json#exports,
 * pi.extensions, bin or a script, so a root would manufacture a surface no caller can
 * reach; measured +19 entry findings with no compliant path to zero), and they would not
 * legalise the two exports those libraries consume either. What is left is a *derived*
 * class: an export whose only consumers the production census itself reports as unused
 * files is the export-granularity shadow of a finding the guard already ignores.
 *
 * These teeth hold that class to its promise:
 *
 * 1. enrolled + derived match                     => clean pass, counted as `cascade`, not legal;
 * 2. the same fact, not enrolled                  => PRODUCTION_CASCADE_EXPANSION (named growth);
 * 3. no cascade block at all                      => NEW_FINDING (the class is opt-in);
 * 4. enrolled, consumer gone                      => PRODUCTION_CASCADE_UNCONSUMED
 *    (the negative control: an export nobody consumes can never be parked here);
 * 5. enrolled, consumer inside the production graph => PRODUCTION_CASCADE_CONSUMER_SHIPPED;
 * 6. enrolled, tree has more consumers than the ledger => PRODUCTION_CASCADE_CONSUMER_MISMATCH;
 * 7. enrolled, census stopped reporting it        => PRODUCTION_CASCADE_STALE.
 */
const SANDBOX = makeSandboxRoot("export-surface-cascade");
after(() => cleanup(SANDBOX));

const DECLARING = "src/lib/digest.ts";
const CONSUMER = "src/extra/case-facts.ts";
const OTHER_CONSUMER = "src/extra/other-facts.ts";
const IDENTITY = `exports:${DECLARING}#digestOf`;

const DECLARING_SOURCE = "export function digestOf(text: string): string {\n  return text;\n}\n";
const CONSUMER_SOURCE =
  `import { digestOf } from "../lib/digest.ts";\n\nexport function factsOf(text: string): string {\n  return digestOf(text);\n}\n`;

/** The production profile's own verdict on the consumer: an unused file. */
function productionReport(options: ProjectOptions = {}): string {
  const file = options.file ?? DECLARING;
  const symbol = options.symbol ?? "digestOf";
  const issues: unknown[] = [{ file, exports: [{ name: symbol, line: 1, col: 16, pos: 15 }] }];
  if (options.unusedFiles !== null) {
    for (const unused of options.unusedFiles ?? [CONSUMER]) issues.push({ file: unused, files: [{ name: unused }] });
  }
  return JSON.stringify({ issues });
}

interface ProjectOptions {
  readonly consumers?: readonly string[];
  /** `null` = the profile reports no unused file, i.e. the consumer is inside the graph. */
  readonly unusedFiles?: readonly string[] | null;
  readonly file?: string;
  readonly symbol?: string;
}

function cascadeProject(name: string, options: ProjectOptions = {}): { root: string; replayDir: string } {
  const root = workspace(SANDBOX, name);
  writeProject(root);
  writeText(root, DECLARING, DECLARING_SOURCE);
  for (const consumer of options.consumers ?? [CONSUMER]) {
    writeText(root, consumer, CONSUMER_SOURCE);
  }
  const replayDir = writeReplay(root, {
    default: JSON.stringify({ issues: [] }),
    production: productionReport(options),
  });
  return { root, replayDir };
}

function cascadeManifest(entries: readonly unknown[]): Record<string, unknown> {
  return {
    productionCascade: {
      owner: "project-owner",
      reason: "the export's only consumer is a module the production census reports as an unused file",
      reviewTrigger: "re-review when the consumer becomes production-reachable, moves, or disappears",
      entries,
    },
  };
}

function run(root: string, replayDir: string, reportName: string): ReturnType<typeof runEntry> {
  return runEntry({
    root,
    reportPath: join(root, reportName),
    extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"],
  });
}

test("an enrolled cascade identity is classified apart from legal, and the derivation ships with the report", () => {
  const { root, replayDir } = cascadeProject("enrolled");
  writeRegistry(root, { manifestPatch: cascadeManifest([{ identity: IDENTITY, consumers: [CONSUMER] }]) });

  const result = run(root, replayDir, "clean.json");
  const report = expectReport(result);

  assert.deepEqual(codes(report), [], "an enrolled, matching cascade identity must be a clean pass");
  assert.equal(result.status, 0, "the entry must exit 0");
  assert.equal(report.summary.cascade, 1, "the finding is counted as cascade");
  assert.equal(report.summary.actionable, 0, "cascade is not debt");
  assert.equal(report.summary.legal, 0, "cascade is not a legal category either");
  assert.equal(report.summary.unclassified, 0);
  assert.equal(report.census.findings[0]?.classification, "cascade");
  assert.equal(report.registry.counts.productionCascade, 1, "the ledger count is the enrolled population");
  assert.deepEqual(
    report.productionCascade.records.map((record) => record.identity),
    [IDENTITY],
    "the report names the enrolled identity",
  );
  assert.deepEqual(
    report.productionCascade.records[0]?.consumers,
    [CONSUMER],
    "the reported consumer set is the one derived from the tree, not a copy of the ledger",
  );
});

test("a cascade candidate outside the ledger is PRODUCTION_CASCADE_EXPANSION, never a silent pass", () => {
  const { root, replayDir } = cascadeProject("expansion");
  writeRegistry(root, { manifestPatch: cascadeManifest([]) });

  const result = run(root, replayDir, "expansion.json");
  const report = expectReport(result);

  assert.equal(result.status, 1, "growth of the class must fail");
  const named = diagnosticsFor(report, "PRODUCTION_CASCADE_EXPANSION");
  assert.equal(named.length, 1, "the failure is named with the new stable code");
  assert.equal(named[0]?.identity, IDENTITY, "and it names the identity it refuses");
  assert.equal(report.summary.cascadeExpansion, 1);
  assert.equal(report.summary.cascade, 0, "an unenrolled identity is not counted as enrolled");
  assert.equal(report.summary.actionable, 0, "a refusal never becomes debt");
});

test("the class does not exist without a productionCascade block: the same finding is NEW_FINDING", () => {
  const { root, replayDir } = cascadeProject("opt-in");
  writeRegistry(root, {});

  const result = run(root, replayDir, "opt-in.json");
  const report = expectReport(result);

  assert.equal(result.status, 1, "an unaudited identity fails even when it satisfies the derivation");
  assert.deepEqual(codes(report), ["NEW_FINDING"], "the cascade class is opt-in, not a default");
  assert.equal(diagnosticsFor(report, "NEW_FINDING")[0]?.identity, IDENTITY);
});

test("an enrolled identity with no shipped consumer is PRODUCTION_CASCADE_UNCONSUMED", () => {
  const { root, replayDir } = cascadeProject("unconsumed", { consumers: [] });
  writeRegistry(root, { manifestPatch: cascadeManifest([{ identity: IDENTITY, consumers: [CONSUMER] }]) });

  const result = run(root, replayDir, "unconsumed.json");
  const report = expectReport(result);

  assert.equal(result.status, 1, "an export nobody consumes must never be parked in the cascade class");
  const named = diagnosticsFor(report, "PRODUCTION_CASCADE_UNCONSUMED");
  assert.equal(named.length, 1);
  assert.equal(named[0]?.identity, IDENTITY);
  assert.equal(report.diff.status, "skipped", "the diff must not classify a population whose ledger no longer matches the tree");
});

test("an enrolled identity whose consumer is inside the production graph is PRODUCTION_CASCADE_CONSUMER_SHIPPED", () => {
  const { root, replayDir } = cascadeProject("shipped", { unusedFiles: null });
  writeRegistry(root, { manifestPatch: cascadeManifest([{ identity: IDENTITY, consumers: [CONSUMER] }]) });

  const result = run(root, replayDir, "shipped.json");
  const report = expectReport(result);

  assert.equal(result.status, 1, "a shipped consumer means the export is live code and needs no classification");
  const named = diagnosticsFor(report, "PRODUCTION_CASCADE_CONSUMER_SHIPPED");
  assert.equal(named.length, 1);
  assert.equal(named[0]?.identity, IDENTITY);
});

test("an enrolled identity whose consumer set changed is PRODUCTION_CASCADE_CONSUMER_MISMATCH", () => {
  const { root, replayDir } = cascadeProject("mismatch", {
    consumers: [CONSUMER, OTHER_CONSUMER],
    unusedFiles: [CONSUMER, OTHER_CONSUMER],
  });
  writeRegistry(root, { manifestPatch: cascadeManifest([{ identity: IDENTITY, consumers: [CONSUMER] }]) });

  const result = run(root, replayDir, "mismatch.json");
  const report = expectReport(result);

  assert.equal(result.status, 1, "the ledger may not describe a consumer set the tree no longer has");
  const named = diagnosticsFor(report, "PRODUCTION_CASCADE_CONSUMER_MISMATCH");
  assert.equal(named.length, 1);
  assert.equal(named[0]?.identity, IDENTITY);
  assert.deepEqual(named[0]?.registered, [CONSUMER], "the refusal shows what the ledger claimed");
  assert.deepEqual(named[0]?.actual, [CONSUMER, OTHER_CONSUMER].sort(), "and what the tree derived");
});

test("the committed cascade ledger is complete, consumer-bound and never double-classified", () => {
  const registry = join(REPO_ROOT, "config", "export-surface");
  const manifest = JSON.parse(readText(join(registry, "manifest.json"))) as {
    productionCascade?: {
      owner?: string;
      reason?: string;
      reviewTrigger?: string;
      entries?: readonly { identity?: string; consumers?: readonly string[] }[];
    };
  };
  const block = manifest.productionCascade;
  assert.ok(block !== undefined, "the terminal state is a signed cascade block, not an empty ledger with two invisible identities");
  for (const key of ["owner", "reason", "reviewTrigger"] as const) {
    assert.ok((block?.[key] ?? "").trim().length > 0, `manifest.productionCascade.${key} is the review record and cannot be blank`);
  }
  const entries = block?.entries ?? [];
  assert.ok(entries.length > 0, "an empty block would mean the class is declared but unused");
  const problems: string[] = [];
  for (const entry of entries) {
    const identity = entry.identity ?? "";
    if (!/^(exports|types):[^#*]+#[^#*]+$/u.test(identity)) problems.push(`${identity}: not one exact finding identity`);
    const consumers = entry.consumers ?? [];
    if (consumers.length === 0) problems.push(`${identity}: enrolled without a consumer, which is exactly what the class forbids`);
    for (const consumer of consumers) {
      if (!consumer.startsWith("src/")) problems.push(`${identity}: consumer ${consumer} is not a shipped module`);
    }
  }
  assert.deepEqual(problems, [], "every cascade record names one identity and the shipped consumers that keep it alive");

  // One identity, one classification: the cascade may not also be legal, debt or an exception.
  const others = new Set<string>([
    ...(JSON.parse(readText(join(registry, "public-contract.json"))) as { entries: { identity: string }[] }).entries.map((entry) => entry.identity),
    ...(JSON.parse(readText(join(registry, "exceptions.json"))) as { entries: { identity: string }[] }).entries.map((entry) => entry.identity),
    ...readText(join(registry, "baseline", "01-src-scenario.jsonl"))
      .split("\n")
      .concat(readText(join(registry, "baseline", "02-src-predicates.jsonl")).split("\n"))
      .filter((line) => line.trim().length > 0)
      .map((line) => (JSON.parse(line) as { identity: string }).identity),
  ]);
  assert.deepEqual(
    entries.map((entry) => entry.identity ?? "").filter((identity) => others.has(identity)),
    [],
    "a cascade identity may not also be a contract entry, an exception or frozen debt",
  );
});

test("an enrolled identity the census stopped reporting is PRODUCTION_CASCADE_STALE", () => {
  const { root, replayDir } = cascadeProject("stale", { file: "src/lib/other.ts", symbol: "otherOf" });
  writeText(root, "src/lib/other.ts", "export function otherOf(text: string): string {\n  return text;\n}\n");
  writeRegistry(root, { manifestPatch: cascadeManifest([{ identity: IDENTITY, consumers: [CONSUMER] }]) });

  const result = run(root, replayDir, "stale.json");
  const report = expectReport(result);

  assert.equal(result.status, 1, "a record that outlives its finding is a stale ledger");
  const named = diagnosticsFor(report, "PRODUCTION_CASCADE_STALE");
  assert.equal(named.length, 1);
  assert.equal(named[0]?.identity, IDENTITY);
});
