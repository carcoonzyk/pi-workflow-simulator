import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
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
import { baselineLine, populationOf, writeRegistry } from "../fixtures/export-surface/ledger.ts";
import { commitAll, pinAnchor, removeGit } from "../fixtures/export-surface/git-anchor.ts";

/**
 * Baseline-anchor teeth (pi-workflow-simulator#97; oracle ruling #92 comment 9915).
 *
 * The baseline may only shrink, so it has to be compared against a commit that **predates
 * the change under review**. These tests are the ones that can tell that apart from the
 * old behaviour, where the anchor defaulted to `HEAD` and a brand-new finding committed
 * together with a matching re-sign was indistinguishable from frozen debt:
 *
 * - A: a committed append + re-sign fails against `git merge-base HEAD origin/main`;
 * - B: the CI channel (`PWS_EXPORT_BASELINE_REF`) is the fact source, and the workflow
 *   actually exports it to the gate (structural guard on `.github/workflows/ci.yml`);
 * - C: an unresolved/absent anchor is a named failure, never a HEAD fallback;
 * - D: a real shrink is still a clean pass, so fail-closed did not break "only remove".
 *
 * Every case drives the public entry (`runEntry`) and reads the machine report; nothing
 * here asserts on a helper's opinion of itself.
 */
const SANDBOX = makeSandboxRoot("export-surface-anchor");
after(() => cleanup(SANDBOX));

const ENV = "PWS_EXPORT_BASELINE_REF";
const OLD = "exports:src/alpha/old.ts#gadget";
const ADDED = "exports:src/alpha/old.ts#spring";
const KEPT = "exports:src/alpha/old.ts#kept";
const GONE = "exports:src/alpha/old.ts#gone";

function rawReport(entries: readonly unknown[]): string {
  return JSON.stringify({ issues: entries });
}

function exportsFinding(file: string, name: string): unknown {
  return { file, exports: [{ name, line: 1, col: 14, pos: 10 }] };
}

/** A replay-driven project, so the teeth do not depend on the local knip binary. */
function caseProject(name: string, findings: readonly unknown[]): { root: string; replayDir: string } {
  const root = workspace(SANDBOX, name);
  writeProject(root);
  const replayDir = writeReplay(root, { default: rawReport(findings), production: rawReport([]) });
  return { root, replayDir };
}

function run(caseValue: { root: string; replayDir: string }, extraArgs: readonly string[] = [], env: Record<string, string> = {}) {
  return runEntry({
    root: caseValue.root,
    reportPath: join(caseValue.root, "report.json"),
    extraArgs: ["--replay", caseValue.replayDir, "--knip-version", "6.44.2", ...extraArgs],
    env,
  });
}

/**
 * A = the frozen base (one actionable identity), B = the feature commit: the ledger gains
 * `ADDED` and the manifest is re-signed, so the only thing that can catch the growth is the
 * external base commit.
 */
function appendedCommit(name: string): { root: string; replayDir: string; base: string; head: string } {
  const caseValue = caseProject(name, [exportsFinding("src/alpha/old.ts", "gadget"), exportsFinding("src/alpha/old.ts", "spring")]);
  const baseRecords = [baselineLine(OLD, { profiles: ["default"] })];
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": baseRecords },
    manifestPatch: { baselinePopulation: populationOf(baseRecords) },
  });
  const base = pinAnchor(caseValue.root, "fixture: A - the frozen base");

  const headRecords = [...baseRecords, baselineLine(ADDED, { profiles: ["default"] })];
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": headRecords },
    manifestPatch: { baselinePopulation: populationOf(headRecords) },
    anchor: false,
  });
  const head = commitAll(caseValue.root, "fixture: B - append an identity and re-sign the ledger");
  return { ...caseValue, base, head };
}

test("A: a committed append with a matching re-sign fails against origin/main and names the identity", () => {
  const caseValue = appendedCommit("append-committed");
  assert.notEqual(caseValue.head, caseValue.base, "the fixture must actually have two commits");
  const result = run(caseValue);
  const report = expectReport(result);

  assert.deepEqual(codes(report), ["BASELINE_MUTATED"], "the gate must name the mutation, not just exit non-zero");
  assert.equal(result.status, 1, "a re-signed append is still growth: the gate must fail");
  const named = diagnosticsFor(report, "BASELINE_MUTATED");
  assert.equal(named.length, 1, "the internal signature matches, so only the external base can name a growth");
  assert.equal(named[0]?.identity, ADDED);
  assert.equal(named[0]?.ref, caseValue.base, "the diagnostic must say which commit refused the append");

  const anchor = report.registry.baseline?.anchor;
  assert.equal(anchor?.status, "ok");
  assert.equal(anchor?.ref, caseValue.base, "the anchor is the merge base, not the commit under review");
  assert.match(anchor?.ref ?? "", /^[0-9a-f]{40}$/u, "the report keeps the full commit object name");
  assert.equal(anchor?.resolvedBy, "merge-base");
  assert.deepEqual(anchor?.added, [ADDED]);
  assert.deepEqual(anchor?.removed, []);
  assert.equal(report.diff.status, "skipped", "a mutated ledger is not a classification input");
});

test("B: PWS_EXPORT_BASELINE_REF is the fact source and yields the same named failure", () => {
  const caseValue = appendedCommit("append-ci-ref");
  const result = run(caseValue, [], { [ENV]: caseValue.base });
  const report = expectReport(result);

  assert.deepEqual(codes(report), ["BASELINE_MUTATED"], "the CI channel must produce the same named failure");
  assert.equal(result.status, 1, "the CI channel must not be ignored in favour of HEAD");
  assert.equal(diagnosticsFor(report, "BASELINE_MUTATED")[0]?.identity, ADDED);
  const anchor = report.registry.baseline?.anchor;
  assert.equal(anchor?.status, "ok");
  assert.equal(anchor?.ref, caseValue.base);
  assert.equal(anchor?.resolvedBy, "environment", "the report must say the CI value was used, not the local merge base");
  assert.deepEqual(anchor?.added, [ADDED]);
  assert.equal(report.diff.status, "skipped");
});

test("B: the CI workflow exports the base to the gate and refuses an empty, all-zero or missing anchor", () => {
  const workflow = readFileSync(join(REPO_ROOT, ".github", "workflows", "ci.yml"), "utf8");
  const lines = workflow.split("\n");

  const jobsLine = lines.findIndex((line) => line.trim() === "jobs:");
  assert.ok(jobsLine >= 0, "the workflow must declare jobs");
  const jobHeaders = lines
    .slice(jobsLine + 1)
    .map((line, offset) => ({ line, index: jobsLine + 1 + offset }))
    .filter(({ line }) => /^  [a-z][a-z0-9-]*:\s*$/u.test(line));
  assert.deepEqual(
    jobHeaders.map(({ line }) => line.trim().replace(/:$/u, "")),
    ["build", "check", "test", "deep"],
    "the workflow must split into the four parallel jobs",
  );
  const deepJob = jobHeaders.find(({ line }) => line.trim() === "deep:");
  assert.ok(deepJob, "the deep job must be one of the four jobs");
  const nextJob = jobHeaders.find(({ index }) => index > deepJob.index);
  const deepEnd = nextJob?.index ?? lines.length;
  const deepLines = lines.slice(deepJob.index, deepEnd);

  assert.match(workflow, /uses: actions\/checkout@v4/u, "the workflow must use the v4 checkout action");
  assert.match(deepLines.join("\n"), /uses: actions\/checkout@v4/u, "the deep job must use the v4 checkout action");
  assert.ok(
    deepLines.some((line) => /^\s+fetch-depth:\s*0\s*$/u.test(line)),
    "the deep checkout must fetch the full history, otherwise the base commit is not an object",
  );

  const envLines = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /^\s*PWS_EXPORT_BASELINE_REF:/u.test(line));
  assert.equal(envLines.length, 1, "the workflow must export PWS_EXPORT_BASELINE_REF once, for the deep gate");
  const envLine = envLines[0]?.index ?? -1;
  assert.ok(envLine > deepJob.index && envLine < deepEnd, "the base ref env must live inside the deep job");
  const indent = (lines[envLine] ?? "").match(/^ */u)?.[0].length ?? -1;
  assert.equal(indent, 6, "the base ref must be job-level env (6 spaces) inside deep, so `gate:part:deep` inherits it");

  const declaration = lines.slice(envLine, envLine + 3).join(" ");
  assert.match(declaration, /github\.event_name == 'pull_request'/u, "the pull-request and push sources must be distinguished");
  assert.match(declaration, /github\.event\.pull_request\.base\.sha/u, "a pull request is anchored to its base commit");
  assert.match(declaration, /github\.event\.before/u, "a push is anchored to the commit it replaced");

  const verifyStep = lines.findIndex((line) => line.trim() === "- name: Verify the baseline anchor");
  assert.ok(verifyStep > deepJob.index && verifyStep < deepEnd, "the anchor is verified in its own step inside deep");
  const verify = lines.findIndex((line) => line.includes("git cat-file -e") && line.includes("^{commit}"));
  assert.ok(verify > verifyStep, "the anchor object must be verified before the gate runs");
  const gate = lines.findIndex((line) => line.trim() === "- run: npm run gate:part:deep");
  assert.ok(gate > verify && gate < deepEnd, "the verification must precede the deep gate part inside deep");
  assert.equal(lines.some((line) => line.trim() === "- run: npm run gate"), false, "the deep job runs its part, not the full gate");
  const verificationBlock = lines.slice(verifyStep, gate).join("\n");
  assert.match(verificationBlock, /\[ -z "\$anchor" \]/u, "an empty base must terminate the job");
  assert.match(verificationBlock, /\*\[!0\]\*/u, "an all-zero before must terminate the job");
  assert.equal((verificationBlock.match(/exit 1/gu) ?? []).length, 3, "each refusal must terminate, not warn");

  assert.equal(/HEAD/u.test(workflow), false, "the workflow must never name HEAD: there is no fallback");
  assert.equal(/\|\|\s*(true|echo)/u.test(workflow), false, "no shell fallback may swallow a failed check");
  assert.equal(/continue-on-error/u.test(workflow), false, "an unusable anchor must fail the job");
});

test("C: an explicit ref that does not resolve is BASELINE_ANCHOR_UNAVAILABLE, never a HEAD fallback", () => {
  const caseValue = caseProject("explicit-missing-ref", [exportsFinding("src/alpha/old.ts", "gadget")]);
  const records = [baselineLine(OLD, { profiles: ["default"] })];
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": records },
    manifestPatch: { baselinePopulation: populationOf(records) },
  });

  const result = run(caseValue, ["--baseline-ref", "refs/heads/does-not-exist"]);
  const report = expectReport(result);

  assert.deepEqual(codes(report), ["BASELINE_ANCHOR_UNAVAILABLE"], "an unusable explicit ref must be named, not silently empty");
  assert.equal(result.status, 1, "an unusable explicit ref must not clean-pass against HEAD");
  const named = diagnosticsFor(report, "BASELINE_ANCHOR_UNAVAILABLE")[0];
  assert.equal(named?.status, "unavailable");
  assert.equal(named?.ref, "refs/heads/does-not-exist", "the diagnostic keeps the value that was asked for");
  assert.equal(named?.resolvedBy, "explicit");
  const anchor = report.registry.baseline?.anchor;
  assert.equal(anchor?.status, "unavailable");
  assert.equal(anchor?.ref, "refs/heads/does-not-exist");
  assert.deepEqual(anchor?.added, []);
  assert.deepEqual(anchor?.removed, []);
  assert.match(anchor?.reason ?? "", /is not a commit/u);
  assert.deepEqual(report.registry.baseline?.signed, report.registry.baseline?.actual, "the signature stays intact: the anchor is the failure");
  assert.equal(report.diff.status, "skipped");
  assert.match(report.diff.reason, /BASELINE_ANCHOR_UNAVAILABLE/u);
});

test("C: a git archive copy has no anchor and fails closed instead of clean-passing", () => {
  const caseValue = caseProject("archive-copy", [exportsFinding("src/alpha/old.ts", "gadget")]);
  const records = [baselineLine(OLD, { profiles: ["default"] })];
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": records },
    manifestPatch: { baselinePopulation: populationOf(records) },
  });
  removeGit(caseValue.root);

  const result = run(caseValue);
  const report = expectReport(result);

  assert.deepEqual(codes(report), ["BASELINE_ANCHOR_UNAVAILABLE"], "a copy without a checkout must be named, not silently empty");
  assert.equal(result.status, 1);
  const named = diagnosticsFor(report, "BASELINE_ANCHOR_UNAVAILABLE")[0];
  assert.equal(named?.status, "unavailable");
  assert.equal(named?.resolvedBy, "merge-base");
  assert.match(named?.reason ?? "", /not a git checkout/u);
  assert.deepEqual(report.registry.baseline?.signed, report.registry.baseline?.actual);
  assert.equal(report.diff.status, "skipped");
});

test("D: deleting an identity the census no longer reports is a clean pass that names the removal", () => {
  const caseValue = caseProject("legal-shrink", [exportsFinding("src/alpha/old.ts", "kept")]);
  const baseRecords = [baselineLine(KEPT, { profiles: ["default"] }), baselineLine(GONE, { profiles: ["default"] })];
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": baseRecords },
    manifestPatch: { baselinePopulation: populationOf(baseRecords) },
  });
  const base = pinAnchor(caseValue.root, "fixture: A - two frozen identities");

  const headRecords = [baselineLine(KEPT, { profiles: ["default"] })];
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": headRecords },
    manifestPatch: { baselinePopulation: populationOf(headRecords) },
    anchor: false,
  });
  commitAll(caseValue.root, "fixture: B - remove the cleaned identity and re-sign");

  const result = run(caseValue);
  const report = expectReport(result);
  assert.equal(result.status, 0, "removal is the whole point of the ratchet");
  assert.deepEqual(codes(report), [], "no BASELINE_* diagnostic may fire on a legal shrink");
  const anchor = report.registry.baseline?.anchor;
  assert.equal(anchor?.status, "ok");
  assert.equal(anchor?.ref, base);
  assert.deepEqual(anchor?.removed, [GONE], "the report must name exactly the identity that was cleaned");
  assert.deepEqual(anchor?.added, []);
  assert.equal(report.diff.status, "applied");
  assert.equal(report.summary.actionable, 1);
});

test("the signed population still refuses a rewritten line the anchor cannot see", () => {
  const caseValue = caseProject("signature-only", [exportsFinding("src/alpha/old.ts", "kept")]);
  const records = [baselineLine(KEPT, { profiles: ["default"] })];
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": records },
    manifestPatch: { baselinePopulation: populationOf(records) },
    anchor: false,
  });
  pinAnchor(caseValue.root, "fixture: A - the signed base");
  // Rewriting the owner keeps the identity set identical, so the external base sees no
  // delta: only the manifest signature can refuse this, and it must still do so.
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(KEPT, { profiles: ["default"], owner: "someone-else" })] },
    manifestPatch: { baselinePopulation: populationOf(records) },
    anchor: false,
  });
  commitAll(caseValue.root, "fixture: B - rewrite a line without re-signing");

  const result = run(caseValue);
  const report = expectReport(result);
  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["BASELINE_MUTATED"]);
  assert.equal(diagnosticsFor(report, "BASELINE_MUTATED")[0]?.identity, undefined, "a signature failure has no identity to name");
  assert.deepEqual(report.registry.baseline?.anchor.added, [], "the identity set did not move, so the anchor is silent by design");
});
