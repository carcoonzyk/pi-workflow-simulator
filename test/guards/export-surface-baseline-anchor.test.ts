import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const ANCHOR_FETCH_LINE = /^\s*git fetch origin '\+refs\/anchors\/\*:refs\/anchors\/\*'\s*$/u;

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

/** The shell block of one named job step, dedented so bash can run it directly. */
function jobStepScript(workflow: string, jobName: string, stepName: string): string {
  const job = workflowJobs(workflow).find((entry) => entry.name === jobName);
  assert.ok(job, `the ${jobName} job must exist`);
  const step = job.lines.findIndex((line) => line.trim() === `- name: ${stepName}`);
  assert.ok(step >= 0, `the ${jobName} job must have step ${stepName}`);
  const runLine = job.lines.findIndex((line, index) => index > step && line.trim() === "run: |");
  assert.ok(runLine > step, `step ${stepName} must carry a shell block`);
  const runIndent = (job.lines[runLine] ?? "").match(/^ */u)?.[0].length ?? 0;
  const body: string[] = [];
  for (let index = runLine + 1; index < job.lines.length; index += 1) {
    const line = job.lines[index] ?? "";
    if (line.trim().length === 0) {
      body.push("");
      continue;
    }
    const indent = line.match(/^ */u)?.[0].length ?? 0;
    if (indent <= runIndent) break;
    body.push(line.slice(runIndent + 2));
  }
  assert.ok(body.length > 0, `step ${stepName} script must not be empty`);
  return body.join("\n");
}

/** The shell block of the deep job's anchor step. */
function anchorStepScript(workflow: string): string {
  return jobStepScript(workflow, "deep", "Verify the baseline anchor");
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

test("B: the CI workflow fetches the pre-release anchors in deep and test and anchors a first release at refs/anchors/pre-release", () => {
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
  for (const jobName of ["deep", "test"] as const) {
    const job = jobs.find((entry) => entry.name === jobName);
    assert.ok(job, `the ${jobName} job must exist`);
    assert.match(job.lines.join("\n"), /uses: actions\/checkout@v4/u, `the ${jobName} job must check out the repository`);
    const checkoutLine = job.lines.findIndex((line) => line.trim() === "- uses: actions/checkout@v4");
    assert.ok(checkoutLine >= 0, `the ${jobName} job must check out the repository`);
    const anchorFetchLines = job.lines.filter((line) => ANCHOR_FETCH_LINE.test(line));
    assert.equal(anchorFetchLines.length, 1, `the ${jobName} job must fetch the pre-release anchor refs exactly once`);
    const anchorFetchLine = job.lines.findIndex((line) => ANCHOR_FETCH_LINE.test(line));
    assert.ok(
      anchorFetchLine > checkoutLine,
      `the ${jobName} anchor refs must be fetched after checkout so refs/anchors/pre-release is a local commit object`,
    );
    const fetchScript = jobStepScript(workflow, jobName, "Fetch the pre-release baseline anchor");
    assert.match(
      fetchScript,
      /^git fetch origin '\+refs\/anchors\/\*:refs\/anchors\/\*'$/mu,
      `the ${jobName} job must run the pre-release anchor fetch after checkout`,
    );
    const gatePart = job.lines.findIndex((line) => line.trim() === `- run: npm run gate:part:${jobName}`);
    assert.ok(gatePart > anchorFetchLine, `the ${jobName} job must fetch the anchors before running its gate part`);
  }
  const checkoutLine = deep.lines.findIndex((line) => line.trim() === "- uses: actions/checkout@v4");
  assert.ok(checkoutLine >= 0, "the deep job must check out the repository");
  const anchorFetchLine = deep.lines.findIndex((line) => ANCHOR_FETCH_LINE.test(line));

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
  const fallbackLine = verifyLines.findIndex((line) => line.trim().startsWith('if [ -z "$anchor" ]'));
  assert.ok(fallbackLine >= 0, "the anchor step must test for an empty candidate");
  const fallbackThen = verifyLines.findIndex((line, index) => index > fallbackLine && line.trim().endsWith("then"));
  assert.ok(fallbackThen > fallbackLine, "the pre-release fallback condition must open a shell branch");
  const fallbackHead = verifyLines.slice(fallbackLine, fallbackThen + 1).join("\n");
  assert.ok(fallbackHead.includes(`[ "$anchor" = "${ALL_ZERO}" ]`), "the all-zero before must share the fallback check");
  assert.ok(fallbackHead.includes("git cat-file -e") && fallbackHead.includes("2>/dev/null"), "an unresolvable candidate must share the fallback check");
  const fallbackEnd = verifyLines.findIndex((line, index) => index > fallbackThen && line.trim() === "fi");
  assert.ok(fallbackEnd > fallbackLine, "the pre-release fallback must be a closed shell branch");
  const fallbackBranch = verifyLines.slice(fallbackLine, fallbackEnd + 1).join("\n");
  assert.match(
    fallbackBranch,
    /anchor="refs\/anchors\/pre-release"/u,
    "an unusable candidate must anchor at the pre-release baseline instead of skipping the anchor check",
  );
  assert.equal(/exit [01]/u.test(fallbackBranch), false, "the fallback is verified by the final commit object check");
  assert.equal(
    /GITHUB_ENV|PWS_EXPORT_BASELINE_REF/u.test(fallbackBranch),
    false,
    "the fallback must verify the pre-release anchor before exporting it",
  );
  const catFileLine = verifyLines.findIndex(
    (line, index) => index > fallbackEnd && line.includes("if ! git cat-file -e") && line.includes("^{commit}"),
  );
  assert.ok(catFileLine > fallbackEnd, "the final commit object check must follow the pre-release fallback");
  assert.equal((verifyText.match(/exit 0/gu) ?? []).length, 0, "the anchor step never treats an anchor as skippable");
  assert.equal(
    (verifyText.match(/exit 1/gu) ?? []).length,
    1,
    "only an anchor that cannot resolve to a commit object terminates the job",
  );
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

test("B: the anchor step falls back to the pre-release baseline for unusable candidates and fails closed without it", () => {
  const workflow = readFileSync(CI_WORKFLOW, "utf8");
  const script = anchorStepScript(workflow);
  const repo = caseProject("anchor-step-repo", [exportsFinding("src/alpha/old.ts", "gadget")]);
  const base = pinAnchor(repo.root, "fixture: the anchor step base");
  const preRelease = commitAll(repo.root, "fixture: the pre-release baseline");
  assert.notEqual(preRelease, base, "the pre-release baseline must be a distinct commit from the base");
  const pinned = git(repo.root, ["update-ref", "refs/anchors/pre-release", preRelease]);
  assert.equal(pinned.status, 0, "could not pin refs/anchors/pre-release: " + pinned.stderr);

  const candidates: readonly (readonly [string, string | undefined])[] = [
    ["all-zero", ALL_ZERO],
    ["empty", ""],
    ["missing", undefined],
    ["unresolvable", "refs/heads/does-not-exist"],
    ["dangling", "b1c51235ab57f4d167ca393f9377a78100000000"],
  ];
  for (const [label, candidate] of candidates) {
    const result = runAnchorStep(script, repo.root, candidate);
    assert.equal(result.status, 0, `a ${label} candidate must fall back to the pre-release baseline`);
    assert.equal(
      result.exported.trim(),
      "PWS_EXPORT_BASELINE_REF=" + preRelease,
      `a ${label} candidate must anchor at the pre-release baseline commit instead of skipping the check`,
    );
    assert.notEqual(
      result.exported.trim(),
      "PWS_EXPORT_BASELINE_REF=" + base,
      `a ${label} candidate must not fall back to the base commit or HEAD`,
    );
  }

  const noPreRelease = caseProject("anchor-step-no-pre-release", [exportsFinding("src/alpha/old.ts", "gadget")]);
  pinAnchor(noPreRelease.root, "fixture: no pre-release anchor");
  for (const [label, candidate] of candidates) {
    const missingFirst = runAnchorStep(script, noPreRelease.root, candidate);
    assert.equal(
      missingFirst.status,
      1,
      `a ${label} candidate without the pre-release baseline must fail closed instead of skipping`,
    );
    assert.match(missingFirst.output, /refs\/anchors\/pre-release/u, "the refusal names the pre-release ref it needed");
    assert.match(missingFirst.output, /not a commit/u, "the refusal names the missing anchor object");
    assert.equal(missingFirst.exported.trim(), "", "a missing pre-release baseline must never be exported");
  }

  const verified = runAnchorStep(script, repo.root, base);
  assert.equal(verified.status, 0, "a real base commit must pass verification");
  assert.equal(verified.exported.trim(), `PWS_EXPORT_BASELINE_REF=${base}`, "the verified commit is exported to the deep gate");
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

test("CI: the test job clones the pinned public upstream and exports PI_SUBAGENTS_UPSTREAM before its gate part", () => {
  const workflow = readFileSync(CI_WORKFLOW, "utf8");
  const testJob = workflowJobs(workflow).find((job) => job.name === "test");
  assert.ok(testJob, "the test job must exist");
  const checkoutLine = testJob.lines.findIndex((line) => line.trim() === "- uses: actions/checkout@v4");
  const anchorFetchLine = testJob.lines.findIndex((line) => ANCHOR_FETCH_LINE.test(line));
  const upstreamStep = testJob.lines.findIndex((line) => line.trim() === "- name: Fetch the pinned public upstream");
  const testGate = testJob.lines.findIndex((line) => line.trim() === "- run: npm run gate:part:test");
  assert.ok(checkoutLine >= 0, "the test job must check out the repository");
  assert.ok(anchorFetchLine > checkoutLine, "the test job must fetch the anchor refs after checkout");
  assert.ok(upstreamStep > checkoutLine, "the test job must have a pinned public upstream step after checkout");
  assert.ok(anchorFetchLine < testGate, "the test job must fetch the anchor refs before its gate part");
  assert.ok(upstreamStep < testGate, "the upstream checkout must exist before the test gate part runs");

  const upstreamScript = jobStepScript(workflow, "test", "Fetch the pinned public upstream");
  assert.match(
    upstreamScript,
    /^git clone https:\/\/github\.com\/nicobailon\/pi-subagents\.git "\$upstream"$/mu,
    "the test job must clone the public nicobailon/pi-subagents repository",
  );
  assert.match(
    upstreamScript,
    /^commit=d85cc77024c745df19a84ed5b676ae2327331091$/mu,
    "the upstream checkout must pin the vendored pi-subagents commit exactly",
  );
  assert.match(
    upstreamScript,
    /^git -C "\$upstream" checkout --detach "\$commit"$/mu,
    "the clone must check out the pinned upstream commit",
  );
  assert.match(
    upstreamScript,
    /^echo "PI_SUBAGENTS_UPSTREAM=\$upstream" >> "\$GITHUB_ENV"$/mu,
    "the test job must export PI_SUBAGENTS_UPSTREAM for gate:part:test",
  );
  assert.equal(/rm[^\n]*\.git|\$upstream\/\.git/u.test(upstreamScript), false, "the upstream checkout must keep .git");
  const exports = testJob.lines.filter(
    (line) => /^\s*echo "PI_SUBAGENTS_UPSTREAM=\$upstream" >> "\$GITHUB_ENV"\s*$/u.test(line),
  );
  assert.equal(exports.length, 1, "the test job must export PI_SUBAGENTS_UPSTREAM exactly once");
});

/** The checkout step of one job, sliced from its `- uses: actions/checkout@v4` line to the next step. */
function checkoutStepText(job: JobBlock): string {
  const checkoutLine = job.lines.findIndex((line) => line.trim() === "- uses: actions/checkout@v4");
  assert.ok(checkoutLine >= 0, `the ${job.name} job must check out the repository with actions/checkout@v4`);
  const nextStep = job.lines.findIndex((line, index) => index > checkoutLine && /^ {6}- /u.test(line));
  return job.lines.slice(checkoutLine, nextStep < 0 ? job.lines.length : nextStep).join("\n");
}

/** actions/checkout checks out a single commit when `fetch-depth` is omitted. */
function effectiveFetchDepth(job: JobBlock): number {
  const declared = /^\s+fetch-depth:\s*(\d+)\s*$/mu.exec(checkoutStepText(job));
  return declared === null ? 1 : Number(declared[1]);
}

test("CI: the test job checks out the full history the build-state measurement copy fetches from", () => {
  // export-surface-build-state.test.ts copies the tree and runs
  //   git fetch <REPO_ROOT> HEAD -> git update-ref refs/heads/measurement FETCH_HEAD
  // A shallow checkout refuses to update its root: the fetch warns, leaves FETCH_HEAD
  // empty, and update-ref dies with "FETCH_HEAD: not a valid SHA1" (run 51973048268, #160).
  const workflow = readFileSync(CI_WORKFLOW, "utf8");
  const testJob = workflowJobs(workflow).find((job) => job.name === "test");
  assert.ok(testJob, "the test job must exist");
  const depth = effectiveFetchDepth(testJob);
  assert.equal(
    depth,
    0,
    "the test job checkout must fetch the full history (fetch-depth: 0): the build-state guard fetches from this checkout into a scratch repository and a shallow root refuses the fetch",
  );

  // Replay the measurement-copy git sequence against a real clone taken with the
  // workflow's effective depth, so the assertion measures git's own behaviour.
  const source = workspace(SANDBOX, "test-checkout-source");
  writeFileSync(join(source, "fixture.txt"), "one\n");
  commitAll(source, "fixture: the first commit");
  writeFileSync(join(source, "fixture.txt"), "two\n");
  const sourceHead = commitAll(source, "fixture: the second commit");

  const clone = join(SANDBOX, "test-checkout-clone");
  rmSync(clone, { recursive: true, force: true });
  const cloned = spawnSync(
    "git",
    ["clone", "--quiet", ...(depth > 0 ? ["--depth", String(depth)] : []), `file://${source}`, clone],
    { encoding: "utf8" },
  );
  assert.equal(cloned.status, 0, `git clone at fetch-depth ${String(depth)} failed: ${cloned.stderr}`);

  const measurement = workspace(SANDBOX, "test-checkout-measurement");
  const initialised = git(measurement, ["init", "-q"]);
  assert.equal(initialised.status, 0, `the measurement copy could not be initialised: ${initialised.stderr.trim()}`);
  const fetched = git(measurement, ["fetch", "-q", "--no-tags", clone, "HEAD"]);
  assert.equal(fetched.status, 0, `the measurement copy could not fetch from the test checkout: ${fetched.stderr.trim()}`);
  const pinned = git(measurement, ["update-ref", "refs/heads/measurement", "FETCH_HEAD"]);
  assert.equal(
    pinned.status,
    0,
    `fetch-depth ${String(depth)} left the measurement copy unable to pin FETCH_HEAD: ${pinned.stderr.trim()}`,
  );
  const resolved = git(measurement, ["rev-parse", "--verify", "refs/heads/measurement"]);
  assert.equal(resolved.status, 0, "the measurement copy must resolve the pinned commit");
  assert.equal(resolved.stdout.trim(), sourceHead, "the measurement copy must carry the commit under test");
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
