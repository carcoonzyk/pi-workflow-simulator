import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
import { commitAll, git, pinAnchor, removeGit } from "../fixtures/export-surface/git-anchor.ts";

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

const CI_WORKFLOW = join(REPO_ROOT, ".github", "workflows", "ci.yml");
const ALL_ZERO = "0".repeat(40);

interface JobBlock {
  readonly name: string;
  readonly lines: readonly string[];
}

function workflowJobs(workflow: string): JobBlock[] {
  const lines = workflow.split("\n");
  const jobsLine = lines.findIndex((line) => line.trim() === "jobs:");
  assert.ok(jobsLine >= 0, "the workflow must declare jobs");
  const headers = lines
    .slice(jobsLine + 1)
    .map((line, offset) => ({ line, index: jobsLine + 1 + offset }))
    .filter(({ line }) => /^  [a-z][a-z0-9-]*:\s*$/u.test(line));
  return headers.map((header, position) => ({
    name: header.line.trim().replace(/:$/u, ""),
    lines: lines.slice(header.index, headers[position + 1]?.index ?? lines.length),
  }));
}

/** The shell block of the deep job's anchor step, dedented so bash can run it directly. */
function anchorStepScript(workflow: string): string {
  const deep = workflowJobs(workflow).find((job) => job.name === "deep");
  assert.ok(deep, "the deep job must exist");
  const step = deep.lines.findIndex((line) => line.trim() === "- name: Verify the baseline anchor");
  assert.ok(step >= 0, "the deep job must have the anchor verification step");
  const runLine = deep.lines.findIndex((line, index) => index > step && line.trim() === "run: |");
  assert.ok(runLine > step, "the anchor step must carry a shell block");
  const runIndent = (deep.lines[runLine] ?? "").match(/^ */u)?.[0].length ?? 0;
  const body: string[] = [];
  for (let index = runLine + 1; index < deep.lines.length; index += 1) {
    const line = deep.lines[index] ?? "";
    if (line.trim().length === 0) {
      body.push("");
      continue;
    }
    const indent = line.match(/^ */u)?.[0].length ?? 0;
    if (indent <= runIndent) break;
    body.push(line.slice(runIndent + 2));
  }
  assert.ok(body.length > 0, "the anchor step script must not be empty");
  return body.join("\n");
}

function runAnchorStep(script: string, cwd: string, candidate: string | undefined) {
  const dir = mkdtempSync(join(SANDBOX, "anchor-step-"));
  const scriptPath = join(dir, "anchor-step.sh");
  const envFile = join(dir, "github-env");
  writeFileSync(scriptPath, `${script}\n`);
  writeFileSync(envFile, "");
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    HOME: process.env["HOME"] ?? "",
    GITHUB_ENV: envFile,
    GITHUB_OUTPUT: join(dir, "github-output"),
  };
  if (candidate !== undefined) env["BASELINE_ANCHOR_CANDIDATE"] = candidate;
  const result = spawnSync("bash", [scriptPath], { cwd, encoding: "utf8", env });
  return {
    status: result.status,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    exported: readFileSync(envFile, "utf8"),
  };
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

test("B: the CI workflow fetches the pre-release anchors and anchors a first release at refs/anchors/pre-release", () => {
  const workflow = readFileSync(CI_WORKFLOW, "utf8");
  const jobs = workflowJobs(workflow);
  assert.deepEqual(
    jobs.map((job) => job.name),
    ["build", "check", "test", "deep"],
    "the workflow must split into the four parallel jobs",
  );
  const deep = jobs.find((job) => job.name === "deep");
  assert.ok(deep, "the deep job must be one of the four jobs");
  const deepText = deep.lines.join("\n");

  assert.match(workflow, /uses: actions\/checkout@v4/u, "the workflow must use the v4 checkout action");
  assert.match(deepText, /uses: actions\/checkout@v4/u, "the deep job must use the v4 checkout action");
  assert.ok(
    deep.lines.some((line) => /^\s+fetch-depth:\s*0\s*$/u.test(line)),
    "the deep checkout must fetch the full history, otherwise the base commit is not an object",
  );
  const checkoutLine = deep.lines.findIndex((line) => line.trim() === "- uses: actions/checkout@v4");
  assert.ok(checkoutLine >= 0, "the deep job must check out the repository");
  const anchorFetchLines = deep.lines.filter(
    (line) => line.includes("git fetch origin") && line.includes("+refs/anchors/*:refs/anchors/*"),
  );
  assert.equal(anchorFetchLines.length, 1, "the deep job must fetch the pre-release anchor refs exactly once");
  const anchorFetchLine = deep.lines.findIndex(
    (line) => line.includes("git fetch origin") && line.includes("+refs/anchors/*:refs/anchors/*"),
  );
  assert.ok(
    anchorFetchLine > checkoutLine,
    "the anchor refs must be fetched after checkout so refs/anchors/pre-release is a local commit object",
  );

  const candidateLines = deep.lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /^\s*BASELINE_ANCHOR_CANDIDATE:/u.test(line));
  assert.equal(candidateLines.length, 1, "the deep job must declare the anchor candidate once");
  const candidateLine = candidateLines[0]?.index ?? -1;
  const indent = (deep.lines[candidateLine] ?? "").match(/^ */u)?.[0].length ?? -1;
  assert.equal(indent, 6, "the anchor candidate must be job-level env (6 spaces) inside deep, so the anchor step inherits it");
  const declaration = deep.lines.slice(candidateLine, candidateLine + 3).join(" ");
  assert.match(declaration, /github\.event_name == 'pull_request'/u, "the pull-request and push sources must be distinguished");
  assert.match(declaration, /github\.event\.pull_request\.base\.sha/u, "a pull request is anchored to its base commit");
  assert.match(declaration, /github\.event\.before/u, "a push is anchored to the commit it replaced");

  const verifyStep = deep.lines.findIndex((line) => line.trim() === "- name: Verify the baseline anchor");
  assert.ok(verifyStep >= 0, "the anchor is verified in its own step inside deep");
  assert.ok(anchorFetchLine < verifyStep, "the anchor refs must be fetched before the anchor is verified");
  const gate = deep.lines.findIndex((line) => line.trim() === "- run: npm run gate:part:deep");
  assert.ok(gate > verifyStep, "the verification must precede the deep gate part inside deep");
  assert.equal(
    workflow.split("\n").some((line) => line.trim() === "- run: npm run gate"),
    false,
    "the deep job runs its part, not the full gate",
  );

  const verifyLines = deep.lines.slice(verifyStep, gate);
  const verifyText = verifyLines.join("\n");
  assert.match(verifyText, /\[ -z "\$anchor" \]/u, "an empty base must terminate the job");
  const allZeroLine = verifyLines.findIndex((line) => line.includes(`[ "$anchor" = "${ALL_ZERO}" ]`));
  assert.ok(allZeroLine >= 0, "the all-zero before must be recognised by its exact marker");
  const catFileLine = verifyLines.findIndex((line) => line.includes("git cat-file -e") && line.includes("^{commit}"));
  assert.ok(catFileLine > allZeroLine, "the first-release marker must be handled before the commit object check");
  const allZeroEnd = verifyLines.findIndex((line, index) => index > allZeroLine && line.trim() === "fi");
  assert.ok(allZeroEnd > allZeroLine, "the first-release branch must be a closed shell branch");
  const allZeroBranch = verifyLines.slice(allZeroLine, allZeroEnd).join("\n");
  assert.match(
    allZeroBranch,
    /anchor="refs\/anchors\/pre-release"/u,
    "a first release anchors at the pre-release baseline instead of skipping the anchor check",
  );
  assert.equal(/exit 0/u.test(allZeroBranch), false, "a first release must not skip the anchor check");
  assert.equal(
    /GITHUB_ENV|PWS_EXPORT_BASELINE_REF/u.test(allZeroBranch),
    false,
    "a first release verifies the pre-release anchor before exporting it",
  );
  assert.equal((verifyText.match(/exit 0/gu) ?? []).length, 0, "the anchor step never treats an anchor as skippable");
  assert.equal((verifyText.match(/exit 1/gu) ?? []).length, 2, "empty and unresolvable anchors each terminate, not warn");
  const resolveLine = verifyLines.findIndex((line) => line.includes('anchor="$(git rev-parse --verify --quiet "${anchor}^{commit}")"'));
  assert.ok(resolveLine > catFileLine, "the verified anchor must resolve to a full commit object name");
  const exportLine = verifyLines.findIndex((line) => line.includes('echo "PWS_EXPORT_BASELINE_REF=$anchor" >> "$GITHUB_ENV"'));
  assert.equal(
    verifyLines.filter((line) => line.includes('echo "PWS_EXPORT_BASELINE_REF=$anchor" >> "$GITHUB_ENV"')).length,
    1,
    "the verified anchor is exported once, for the deep gate",
  );
  assert.ok(exportLine > resolveLine, "the resolved anchor is exported only after the commit object check");

  assert.equal(/HEAD/u.test(workflow), false, "the workflow must never name HEAD: there is no fallback");
  assert.equal(/\|\|\s*(true|echo)/u.test(workflow), false, "no shell fallback may swallow a failed check");
  assert.equal(/continue-on-error/u.test(workflow), false, "an unusable anchor must fail the job");
});

test("B: the anchor step anchors the all-zero before at the pre-release baseline and exports only a verified commit", () => {
  const workflow = readFileSync(CI_WORKFLOW, "utf8");
  const script = anchorStepScript(workflow);
  const repo = caseProject("anchor-step-repo", [exportsFinding("src/alpha/old.ts", "gadget")]);
  const base = pinAnchor(repo.root, "fixture: the anchor step base");
  const preRelease = commitAll(repo.root, "fixture: the pre-release baseline");
  assert.notEqual(preRelease, base, "the pre-release baseline must be a distinct commit from the base");
  const pinned = git(repo.root, ["update-ref", "refs/anchors/pre-release", preRelease]);
  assert.equal(pinned.status, 0, "could not pin refs/anchors/pre-release: " + pinned.stderr);

  const first = runAnchorStep(script, repo.root, ALL_ZERO);
  assert.equal(first.status, 0, "the all-zero before must not fail the first release");
  assert.equal(
    first.exported.trim(),
    "PWS_EXPORT_BASELINE_REF=" + preRelease,
    "a first release must anchor at the pre-release baseline commit instead of skipping the check",
  );
  assert.notEqual(
    first.exported.trim(),
    "PWS_EXPORT_BASELINE_REF=" + base,
    "a first release must not fall back to the base commit or HEAD",
  );

  const noPreRelease = caseProject("anchor-step-no-pre-release", [exportsFinding("src/alpha/old.ts", "gadget")]);
  pinAnchor(noPreRelease.root, "fixture: no pre-release anchor");
  const missingFirst = runAnchorStep(script, noPreRelease.root, ALL_ZERO);
  assert.equal(
    missingFirst.status,
    1,
    "a first release without the pre-release baseline must fail closed instead of skipping",
  );
  assert.match(missingFirst.output, /refs\/anchors\/pre-release/u, "the refusal names the pre-release ref it needed");
  assert.match(missingFirst.output, /not a commit/u, "the refusal names the missing anchor object");
  assert.equal(missingFirst.exported.trim(), "", "a missing pre-release baseline must never be exported");

  const verified = runAnchorStep(script, repo.root, base);
  assert.equal(verified.status, 0, "a real base commit must pass verification");
  assert.equal(verified.exported.trim(), `PWS_EXPORT_BASELINE_REF=${base}`, "the verified commit is exported to the deep gate");

  const empty = runAnchorStep(script, repo.root, "");
  assert.equal(empty.status, 1, "an empty anchor must terminate the job");
  assert.match(empty.output, /empty/u, "the refusal names the empty anchor");
  assert.equal(empty.exported.trim(), "", "an empty anchor must never be exported");

  const missing = runAnchorStep(script, repo.root, undefined);
  assert.equal(missing.status, 1, "a missing anchor must terminate the job");

  const unresolved = runAnchorStep(script, repo.root, "refs/heads/does-not-exist");
  assert.equal(unresolved.status, 1, "an anchor that is not a commit object must terminate the job");
  assert.match(unresolved.output, /not a commit/u, "the refusal names the unresolvable anchor");
  assert.equal(unresolved.exported.trim(), "", "an unresolvable anchor must never be exported");
});

test("CI: check downloads dist from build and test prepares the writable /mnt/tmp scratch root", () => {
  const workflow = readFileSync(CI_WORKFLOW, "utf8");
  const jobs = workflowJobs(workflow);
  const check = jobs.find((job) => job.name === "check");
  const testJob = jobs.find((job) => job.name === "test");
  assert.ok(check, "the check job must exist");
  assert.ok(testJob, "the test job must exist");

  assert.match(check.lines.join("\n"), /^\s+needs:\s*build\s*$/mu, "the check job must wait for the build job");
  const download = check.lines.findIndex((line) => line.trim() === "- uses: actions/download-artifact@v4");
  const checkGate = check.lines.findIndex((line) => line.trim() === "- run: npm run gate:part:check");
  assert.ok(download >= 0 && download < checkGate, "the check job must download the dist artifact before running its gate part");
  const downloadBlock = check.lines.slice(download, checkGate).join("\n");
  assert.match(downloadBlock, /^\s+name:\s*dist\s*$/mu, "the downloaded artifact must be dist");
  assert.match(downloadBlock, /^\s+path:\s*dist\s*$/mu, "dist must land at the package root");

  const prepare = testJob.lines.findIndex((line) => line.includes("mkdir -p /mnt/tmp"));
  const testGate = testJob.lines.findIndex((line) => line.trim() === "- run: npm run gate:part:test");
  assert.ok(prepare >= 0, "the test job must create the /mnt/tmp scratch root the projection fixture hardcodes");
  assert.ok(prepare < testGate, "the scratch root must exist before the test gate part runs");
  const prepareBlock = testJob.lines.slice(Math.max(0, prepare - 3), testGate).join("\n");
  assert.match(prepareBlock, /(?:chmod|chown)[^\n]*\/mnt\/tmp/u, "the scratch root must be writable by the runner user");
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
