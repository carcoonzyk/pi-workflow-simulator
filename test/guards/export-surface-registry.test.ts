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
  workspace,
  writeProject,
  writeReplay,
} from "../fixtures/export-surface/harness.ts";
import { baselineLine, contractEntry, exceptionEntry, populationOf, writeRegistry } from "../fixtures/export-surface/ledger.ts";

/**
 * Registry teeth (pi-workflow-simulator#91; ADR #89 sections 2-3, teeth 5-6).
 *
 * A ledger is only worth having if a malformed one is refused by name. Each test below
 * breaks exactly one property and asserts the *specific* code and the specific field it
 * names: a broad glob, a missing owner, a missing evidence list, a duplicate
 * classification, an unlisted shard, an unlisted file, or an export that is on the
 * published surface and therefore needs contract evidence rather than an exemption.
 */
const SANDBOX = makeSandboxRoot("export-surface-registry");
after(() => cleanup(SANDBOX));

const DIGEST = "exports:src/agents/digest.ts#canonicalAgentDigestInput";
const PREFLIGHT = "exports:src/contracts/preflight.ts#PREFLIGHT_CONTRACT_VERSION";

function report(entries: readonly unknown[]): string {
  return JSON.stringify({ issues: entries });
}

function exportsFinding(file: string, name: string): unknown {
  return { file, exports: [{ name, line: 1, col: 14, pos: 10 }] };
}

function typesFinding(file: string, name: string): unknown {
  return { file, types: [{ name, line: 2, col: 18, pos: 20 }] };
}

interface Case {
  readonly root: string;
  readonly replayDir: string;
}

function prepare(name: string, entries: readonly unknown[]): Case {
  const root = workspace(SANDBOX, name);
  writeProject(root);
  const replayDir = writeReplay(root, { default: report(entries), production: report([]) });
  return { root, replayDir };
}

function run(testCase: Case, extraArgs: readonly string[] = []) {
  return runEntry({
    root: testCase.root,
    reportPath: join(testCase.root, "report.json"),
    extraArgs: ["--replay", testCase.replayDir, "--knip-version", "6.44.2", ...extraArgs],
  });
}

test("a ledger directory that does not exist is REGISTRY_MISSING and nothing is classified", () => {
  const { root, replayDir } = prepare("missing-ledger", [exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput")]);
  const result = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const reportOut = expectReport(result);
  const missing = diagnosticsFor(reportOut, "REGISTRY_MISSING");
  assert.equal(missing.length, 1);
  assert.ok(missing[0]?.message.includes("ledger directory is missing"));
  assert.equal(reportOut.diff.status, "skipped");
  assert.equal(result.status, 1);
});

test("an exception without an owner is REGISTRY_EXCEPTION_INCOMPLETE and names the missing field", () => {
  const { root, replayDir } = prepare("exception-no-owner", [exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput")]);
  writeRegistry(root, { exceptionEntries: [exceptionEntry(DIGEST, { owner: undefined })] });
  const reportOut = expectReport(run({ root, replayDir }));
  const incomplete = diagnosticsFor(reportOut, "REGISTRY_EXCEPTION_INCOMPLETE");
  assert.equal(incomplete.length, 1);
  assert.deepEqual(incomplete[0]?.missing, ["owner"]);
  assert.equal(incomplete[0]?.identity, DIGEST);
  assert.equal(reportOut.diff.status, "skipped");
});

test("an exception without evidence is REGISTRY_SCHEMA_INVALID and names the field", () => {
  const { root, replayDir } = prepare("exception-no-evidence", [exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput")]);
  writeRegistry(root, { exceptionEntries: [exceptionEntry(DIGEST, { evidence: [] })] });
  const reportOut = expectReport(run({ root, replayDir }));
  const invalid = diagnosticsFor(reportOut, "REGISTRY_SCHEMA_INVALID").find((item) => item.message.includes("exceptions.json.evidence"));
  assert.ok(invalid !== undefined, "the refusal must name the field that is empty");
});

test("an exception without a review trigger is REGISTRY_SCHEMA_INVALID, so no permanent whitelist can exist", () => {
  const { root, replayDir } = prepare("exception-no-trigger", [exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput")]);
  writeRegistry(root, { exceptionEntries: [exceptionEntry(DIGEST, { reviewTrigger: "" })] });
  const reportOut = expectReport(run({ root, replayDir }));
  assert.ok(diagnosticsFor(reportOut, "REGISTRY_SCHEMA_INVALID").some((item) => item.message.includes("reviewTrigger is required")));
});

test("a glob in place of one identity is REGISTRY_BROAD_GLOB, not a prefix exemption", () => {
  const { root, replayDir } = prepare("broad-glob", [exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput")]);
  writeRegistry(root, { exceptionEntries: [exceptionEntry("exports:src/agents/*")] });
  const reportOut = expectReport(run({ root, replayDir }));
  const broad = diagnosticsFor(reportOut, "REGISTRY_BROAD_GLOB");
  assert.equal(broad.length, 1);
  assert.equal(broad[0]?.identity, "exports:src/agents/*");
  assert.equal(reportOut.diff.status, "skipped");
});

test("the same identity classified twice is REGISTRY_DUPLICATE_CLASSIFICATION naming both places", () => {
  const { root, replayDir } = prepare("duplicate-class", [exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput")]);
  writeRegistry(root, { contractEntries: [contractEntry(DIGEST)], exceptionEntries: [exceptionEntry(DIGEST)] });
  const reportOut = expectReport(run({ root, replayDir }));
  const duplicate = diagnosticsFor(reportOut, "REGISTRY_DUPLICATE_CLASSIFICATION").find((item) => item.identity === DIGEST);
  assert.ok(duplicate !== undefined);
  assert.equal(duplicate.first, "public-contract.json");
  assert.equal(duplicate.second, "exceptions.json");
});

test("the same shard declared twice is REGISTRY_SHARD_DUPLICATE", () => {
  const { root, replayDir } = prepare("shard-duplicate", []);
  writeRegistry(root, { shards: ["baseline/01-core.jsonl", "baseline/01-core.jsonl"] });
  const reportOut = expectReport(run({ root, replayDir }));
  assert.ok(diagnosticsFor(reportOut, "REGISTRY_SHARD_DUPLICATE").some((item) => item.shard === "baseline/01-core.jsonl"));
});

test("a shard the manifest does not declare is REGISTRY_SHARD_EXTRA, because it would never be read", () => {
  const { root, replayDir } = prepare("shard-extra", []);
  writeRegistry(root, { shardLines: { "baseline/01-core.jsonl": [], "baseline/99-unlisted.jsonl": [] } });
  const reportOut = expectReport(run({ root, replayDir }));
  const extra = diagnosticsFor(reportOut, "REGISTRY_SHARD_EXTRA");
  assert.equal(extra.length, 1);
  assert.equal(extra[0]?.shard, "baseline/99-unlisted.jsonl");
});

test("a debt in the last declared shard is seen, so a first-N shard read cannot pass", () => {
  // #89 section 2: every declared shard must be read ("禁止只扫前 N"). A stale debt that
  // lives in the *last* shard is exactly what a truncated read loop swallows: the debt
  // stops being reported and the guard claims the ledger is clean.
  const { root, replayDir } = prepare("last-shard-stale", []);
  writeRegistry(root, {
    shards: ["baseline/01-core.jsonl", "baseline/02-cleanup.jsonl"],
    shardLines: {
      "baseline/01-core.jsonl": [],
      "baseline/02-cleanup.jsonl": [baselineLine(DIGEST)],
    },
  });
  const reportOut = expectReport(run({ root, replayDir }));
  assert.deepEqual(codes(reportOut), ["STALE_BASELINE"], "the debt in the last shard must be reported");
  const stale = diagnosticsFor(reportOut, "STALE_BASELINE")[0];
  assert.equal(stale?.identity, DIGEST);
  assert.ok(
    stale?.where?.startsWith("baseline/02-cleanup.jsonl:"),
    `the diagnostic must point at the last shard, got ${String(stale?.where)}`,
  );
  // Structural proof, independent of what the shard happens to contain: the loader visited
  // every declared shard. A truncated loop fails here even when the skipped shard is empty.
  assert.deepEqual(reportOut.registry.shards.declared, ["baseline/01-core.jsonl", "baseline/02-cleanup.jsonl"]);
  assert.deepEqual(
    reportOut.registry.shards.visited,
    reportOut.registry.shards.declared,
    "every declared shard must be visited by the loader",
  );
});

test("a shard the manifest declares but that is absent is REGISTRY_SHARD_MISSING", () => {
  const { root, replayDir } = prepare("shard-missing", []);
  writeRegistry(root, {
    shards: ["baseline/01-core.jsonl", "baseline/02-cleanup.jsonl"],
    omitFiles: ["baseline/02-cleanup.jsonl"],
  });
  const reportOut = expectReport(run({ root, replayDir }));
  const missing = diagnosticsFor(reportOut, "REGISTRY_SHARD_MISSING");
  assert.equal(missing.length, 1);
  assert.equal(missing[0]?.shard, "baseline/02-cleanup.jsonl");
});

test("an unknown manifest key is REGISTRY_SCHEMA_INVALID naming the key", () => {
  const { root, replayDir } = prepare("manifest-unknown-key", []);
  writeRegistry(root, { manifestPatch: { owners: {} } });
  const reportOut = expectReport(run({ root, replayDir }));
  assert.ok(diagnosticsFor(reportOut, "REGISTRY_SCHEMA_INVALID").some((item) => item.message.includes("unknown key 'owners'")));
});

test("a ledger record marked unclassified is UNCLASSIFIED_FINDING, so relabelling cannot reach zero", () => {
  const { root, replayDir } = prepare("unclassified", [exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput")]);
  writeRegistry(root, {
    shardLines: { "baseline/01-core.jsonl": [{ identity: DIGEST, classification: "unclassified", owner: "project-owner", reason: "not triaged", profiles: ["default"] }] },
  });
  const reportOut = expectReport(run({ root, replayDir }));
  const unclassified = diagnosticsFor(reportOut, "UNCLASSIFIED_FINDING");
  assert.equal(unclassified.length, 1);
  assert.equal(unclassified[0]?.identity, DIGEST);
  assert.equal(unclassified[0]?.classification, "unclassified");
  assert.equal(reportOut.summary.unclassified, 1);
  assert.equal(reportOut.summary.byCode.UNCLASSIFIED_FINDING, 1);
});

test("an unaudited export on the published contract surface is CONTRACT_SURFACE_EXPANSION, not NEW_FINDING", () => {
  const { root, replayDir } = prepare("contract-expansion", [exportsFinding("src/contracts/preflight.ts", "PREFLIGHT_CONTRACT_VERSION")]);
  writeRegistry(root);
  const reportOut = expectReport(run({ root, replayDir }));
  assert.deepEqual(codes(reportOut), ["CONTRACT_SURFACE_EXPANSION"]);
  const expansion = diagnosticsFor(reportOut, "CONTRACT_SURFACE_EXPANSION")[0];
  assert.equal(expansion?.identity, PREFLIGHT);
  assert.equal(expansion?.module, "src/contracts/preflight.ts");
  assert.deepEqual(expansion?.profiles, ["default"]);
  assert.equal(reportOut.summary.contractExpansion, 1);
});

test("sitting inside contracts/index.ts is the trigger, not an exemption", () => {
  const { root, replayDir } = prepare("contract-barrel", [typesFinding("src/contracts/index.ts", "ShapeContract")]);
  writeRegistry(root);
  const reportOut = expectReport(run({ root, replayDir }));
  const expansion = diagnosticsFor(reportOut, "CONTRACT_SURFACE_EXPANSION")[0];
  assert.equal(expansion?.identity, "types:src/contracts/index.ts#ShapeContract");
  assert.equal(reportOut.summary.newFindings, 0);
});

test("after the contract evidence is audited into the ledger the same finding passes as a legal classification", () => {
  const { root, replayDir } = prepare("contract-audited", [
    exportsFinding("src/contracts/preflight.ts", "PREFLIGHT_CONTRACT_VERSION"),
    exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput"),
  ]);
  writeRegistry(root, {
    contractEntries: [contractEntry(PREFLIGHT, { evidence: ["package.json#exports[./contracts]"] })],
    shardLines: { "baseline/01-core.jsonl": [{ identity: DIGEST, classification: "actionable", owner: "project-owner", reason: "historical debt", profiles: ["default"] }] },
  });
  const reportOut = expectReport(run({ root, replayDir }));
  assert.deepEqual(codes(reportOut), []);
  assert.equal(reportOut.summary.legal, 1);
  assert.equal(reportOut.summary.actionable, 1);
  assert.equal(reportOut.summary.contractExpansion, 0);
});

/**
 * #101 fix round 1 (review B1 / verifier F1): the production cascade is a **fourth**
 * classification of the same identity namespace, so `registry.mjs` folds it into the
 * one-identity-one-classification set. That fold had *wiring but no teeth*: the committed
 * ledger holds no duplicate, so the verifier could empty the cascade branch of the check
 * and all 69 targeted cases stayed green (`06b`). These three arms drive the real loader
 * with an **authored** tree, one per existing classification, so removing the check is
 * observable and the refusal names both places the identity was classified.
 */
function cascadeManifest(entries: readonly unknown[]): Record<string, unknown> {
  return {
    productionCascade: {
      owner: "project-owner",
      reason: "collision probe: this identity is already classified elsewhere",
      reviewTrigger: "never; a collision is a ledger defect, not a review state",
      entries,
    },
  };
}

const CASCADE_ENTRY = { identity: DIGEST, consumers: ["src/dedupe/case-facts.ts"] };

test("a cascade identity may not also be a legal entry or frozen debt: REGISTRY_DUPLICATE_CLASSIFICATION names both places", () => {
  const arms = [
    {
      name: "cascade-vs-contract",
      registry: { contractEntries: [contractEntry(DIGEST)], manifestPatch: cascadeManifest([CASCADE_ENTRY]) },
      first: "public-contract.json",
    },
    {
      name: "cascade-vs-exception",
      registry: { exceptionEntries: [exceptionEntry(DIGEST)], manifestPatch: cascadeManifest([CASCADE_ENTRY]) },
      first: "exceptions.json",
    },
    {
      name: "cascade-vs-baseline",
      registry: {
        shardLines: { "baseline/01-core.jsonl": [baselineLine(DIGEST)] },
        manifestPatch: { ...cascadeManifest([CASCADE_ENTRY]), baselinePopulation: populationOf([baselineLine(DIGEST)]) },
      },
      first: "baseline/01-core.jsonl:1",
    },
  ];
  for (const arm of arms) {
    const { root, replayDir } = prepare(arm.name, [exportsFinding("src/agents/digest.ts", "canonicalAgentDigestInput")]);
    writeRegistry(root, arm.registry);
    const reportOut = expectReport(run({ root, replayDir }));

    const duplicate = diagnosticsFor(reportOut, "REGISTRY_DUPLICATE_CLASSIFICATION").find((item) => item.identity === DIGEST);
    assert.ok(duplicate !== undefined, `${arm.name}: the ledger classified the identity twice and the loader must refuse it`);
    assert.equal(duplicate.first, arm.first, `${arm.name}: the refusal must name the classification that already owns the identity`);
    assert.equal(duplicate.second, "manifest.productionCascade", `${arm.name}: and the cascade enrollment that collides with it`);
    assert.equal(reportOut.registry.ok, false, `${arm.name}: a colliding ledger is invalid, never silently resolved`);
    assert.equal(reportOut.diff.status, "skipped", `${arm.name}: nothing may be classified against a colliding ledger`);
  }
});
