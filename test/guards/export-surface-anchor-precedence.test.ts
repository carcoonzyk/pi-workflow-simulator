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
import { baselineLine, populationOf, writeRegistry } from "../fixtures/export-surface/ledger.ts";
import { commitAll, git, revParse, setOriginMain } from "../fixtures/export-surface/git-anchor.ts";

/**
 * Anchor-source teeth (pi-workflow-simulator#97, hardening round 2).
 *
 * `export-surface-baseline-anchor.test.ts` proves the external base is *used*. These three
 * cases close the two gaps a reader of that file could still exploit:
 *
 * - **`bootstrap` is a failure, not a pass.** An anchor that resolves but holds no
 *   `config/export-surface/manifest.json` (any commit from before the freeze) must be
 *   `BASELINE_ANCHOR_UNAVAILABLE`, otherwise deleting the anchor's ledger from history -
 *   or simply pointing the flag at an older commit - would resurrect the pre-#97
 *   self-comparison and clean-pass. Until round 2 the fixture only covered `unavailable`
 *   (a ref that does not resolve) and a missing checkout, so this class had no tooth.
 * - **The CLI flag outranks the CI variable.** Both directions are driven on one fixture:
 *   an unusable explicit ref fails even though the environment names a usable one, and a
 *   usable explicit ref passes even though the environment names an unusable one. A
 *   precedence slip in either direction flips one of the two runs.
 * - **The environment alone is the upper bound** when the local merge base is a pre-freeze
 *   commit: `resolvedBy` says `environment`, and the anchor is the exported commit rather
 *   than the merge base the local repository would have picked.
 *
 * Every case drives the public entry (`harness.runEntry`) and reads the machine report.
 */
const SANDBOX = makeSandboxRoot("export-surface-anchor-precedence");
after(() => cleanup(SANDBOX));

const ENV = "PWS_EXPORT_BASELINE_REF";
const OLD = "exports:src/alpha/old.ts#gadget";

function rawReport(entries: readonly unknown[]): string {
  return JSON.stringify({ issues: entries });
}

function exportsFinding(file: string, name: string): unknown {
  return { file, exports: [{ name, line: 1, col: 14, pos: 10 }] };
}

interface Case {
  readonly root: string;
  readonly replayDir: string;
}

/** A replay-driven project, so these teeth do not depend on the local knip binary. */
function caseProject(name: string, findings: readonly unknown[]): Case {
  const root = workspace(SANDBOX, name);
  writeProject(root);
  const replayDir = writeReplay(root, { default: rawReport(findings), production: rawReport([]) });
  return { root, replayDir };
}

function run(caseValue: Case, extraArgs: readonly string[] = [], env: Record<string, string> = {}) {
  return runEntry({
    root: caseValue.root,
    reportPath: join(caseValue.root, "report.json"),
    extraArgs: ["--replay", caseValue.replayDir, "--knip-version", "6.44.2", ...extraArgs],
    env,
  });
}

/**
 * Two commits: `beforeFreeze` predates the ledger, `frozen` is the signed base that
 * `writeRegistry` commits and pins `origin/main` to. The absence assertion is the point -
 * without it this file could silently stop testing the `bootstrap` class.
 */
function frozenLedger(name: string): Case & { beforeFreeze: string; frozen: string } {
  const caseValue = caseProject(name, [exportsFinding("src/alpha/old.ts", "gadget")]);
  const records = [baselineLine(OLD, { profiles: ["default"] })];
  const beforeFreeze = commitAll(caseValue.root, "fixture: the commit before the ledger was frozen");
  const absent = git(caseValue.root, ["cat-file", "-e", `${beforeFreeze}:config/export-surface/manifest.json`]);
  assert.notEqual(absent.status, 0, "the pre-freeze commit must not carry the ledger, or this is not the bootstrap class");
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": records },
    manifestPatch: { baselinePopulation: populationOf(records) },
  });
  const frozen = revParse(caseValue.root, "HEAD");
  return { ...caseValue, beforeFreeze, frozen };
}

test("C: an explicit ref from before the freeze is BASELINE_ANCHOR_UNAVAILABLE, not a HEAD fallback", () => {
  const caseValue = frozenLedger("pre-freeze-ref");
  const result = run(caseValue, ["--baseline-ref", caseValue.beforeFreeze]);
  const report = expectReport(result);

  assert.deepEqual(codes(report), ["BASELINE_ANCHOR_UNAVAILABLE"], "an anchor that resolved but holds no ledger must be named");
  assert.equal(result.status, 1, "a pre-freeze anchor is not a clean pass once the ledger is frozen");
  const named = diagnosticsFor(report, "BASELINE_ANCHOR_UNAVAILABLE")[0];
  assert.equal(named?.status, "bootstrap", "the raw status stays in the report, so `not compared` is readable");
  assert.equal(named?.ref, caseValue.beforeFreeze, "the diagnostic keeps the commit that was asked for");
  assert.equal(named?.resolvedBy, "explicit");
  assert.match(named?.reason ?? "", /no ledger at/u);

  const anchor = report.registry.baseline?.anchor;
  assert.equal(anchor?.status, "bootstrap");
  assert.equal(anchor?.ref, caseValue.beforeFreeze);
  assert.notEqual(anchor?.ref, caseValue.frozen, "no HEAD fallback: the frozen commit must not become the anchor");
  assert.deepEqual(anchor?.added, [], "an unreadable anchor derives no additions");
  assert.deepEqual(anchor?.removed, []);
  assert.deepEqual(report.registry.baseline?.signed, report.registry.baseline?.actual, "the signature is intact: the anchor is the failure");
  assert.equal(report.diff.status, "skipped");
  assert.match(report.diff.reason, /BASELINE_ANCHOR_UNAVAILABLE/u);
});

test("B: --baseline-ref outranks PWS_EXPORT_BASELINE_REF in both directions", () => {
  const caseValue = frozenLedger("precedence-both-set");

  // 1) The explicit ref decides even when it is unusable and the environment is usable.
  //    If the environment won, this run would anchor at `frozen` and clean-pass.
  const strict = run(caseValue, ["--baseline-ref", caseValue.beforeFreeze], { [ENV]: caseValue.frozen });
  const refused = expectReport(strict);
  assert.equal(strict.status, 1, "an unusable explicit ref must fail even when the CI variable names a usable base");
  assert.deepEqual(codes(refused), ["BASELINE_ANCHOR_UNAVAILABLE"]);
  assert.equal(refused.registry.baseline?.anchor.ref, caseValue.beforeFreeze, "the explicit commit is the anchor");
  assert.equal(refused.registry.baseline?.anchor.resolvedBy, "explicit");
  assert.equal(refused.diff.status, "skipped");

  // 2) The explicit ref decides even when the environment names an unusable commit.
  //    If the environment won, this run would report `bootstrap` and fail.
  const permissive = run(caseValue, ["--baseline-ref", caseValue.frozen], { [ENV]: caseValue.beforeFreeze });
  const passed = expectReport(permissive);
  assert.equal(permissive.status, 0, "the CI variable must not override an explicit, usable ref");
  assert.deepEqual(codes(passed), [], "a clean ledger against the explicit base has no diagnostics");
  const anchor = passed.registry.baseline?.anchor;
  assert.equal(anchor?.status, "ok");
  assert.equal(anchor?.ref, caseValue.frozen);
  assert.equal(anchor?.resolvedBy, "explicit");
  assert.deepEqual(anchor?.added, []);
  assert.deepEqual(anchor?.removed, []);
  assert.equal(passed.diff.status, "applied");
});

test("B: PWS_EXPORT_BASELINE_REF alone is the upper bound when the merge base is pre-freeze", () => {
  const caseValue = frozenLedger("env-only-source");
  // The local repository would resolve `git merge-base HEAD origin/main` to the pre-freeze
  // commit, so only the CI variable can give this run a usable base.
  setOriginMain(caseValue.root, caseValue.beforeFreeze);
  assert.equal(revParse(caseValue.root, "origin/main"), caseValue.beforeFreeze);

  const result = run(caseValue, [], { [ENV]: caseValue.frozen });
  const report = expectReport(result);

  assert.equal(result.status, 0, "the exported base is usable, so the run must not fall into bootstrap");
  assert.deepEqual(codes(report), []);
  const anchor = report.registry.baseline?.anchor;
  assert.equal(anchor?.status, "ok");
  assert.equal(anchor?.ref, caseValue.frozen, "the CI variable is the upper bound, not the local merge base");
  assert.equal(anchor?.resolvedBy, "environment");
  assert.deepEqual(anchor?.added, []);
  assert.deepEqual(anchor?.removed, []);
  assert.equal(report.diff.status, "applied");
});
