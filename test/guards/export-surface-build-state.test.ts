import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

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
  writeText,
} from "../fixtures/export-surface/harness.ts";
import { baselineLine, censusBuild, writeRegistry } from "../fixtures/export-surface/ledger.ts";

/**
 * Canonical census build-state teeth (pi-workflow-simulator#100; oracle #95/9982 Q2).
 *
 * The defect this file guards: knip maps a `package.json` publish target back to its
 * authored module **only when the compiled file exists** (its debug log prints
 * `Source mapping dist/index.js → src/index.ts` only then). At the same commit this
 * repository therefore measured `default=57` after a build and `default=75` without one,
 * which breaks the reproducibility promise of ADR #89 section 5.
 *
 * The fix is a declared preparation contract (`manifest.censusBuild`) that the entry
 * executes before either profile is measured. These tests drive the **public entry**
 * against **isolated copies of this repository**, so "dist-present and dist-absent
 * converge" and "an unprepared tree is refused by name" are measured on the real input
 * rather than on a fixture that agrees with itself.
 *
 * Scratch trees live under /mnt/tmp (never in the repository) and each test owns its copy.
 */
const SANDBOX = makeSandboxRoot("export-surface-build");
after(() => cleanup(SANDBOX));

/**
 * The public tree's pre-release census baseline anchor (pi-workflow-simulator#157).
 *
 * The release generator records the ledger as it stood before the public census re-sign
 * on `refs/anchors/pre-release`, so the working ledger is compared with a committed copy
 * that predates the release change instead of with itself (#97). CI exports
 * `PWS_EXPORT_BASELINE_REF` from the real base commit; a generated tree falls back to
 * the anchor ref it carries. The measurement copy fetches the anchor commit the same
 * way CI's full-history checkout makes the base commit a local object.
 */
const BASE_REF = process.env["PWS_EXPORT_BASELINE_REF"] ?? "refs/anchors/pre-release";

/** Top-level entries a measurement copy must not inherit from the caller. */
const NOT_INHERITED = new Set(["node_modules", "dist", "artifacts"]);

/**
 * A copy of this repository that is complete enough to run the real canonical build:
 * sources, config, ledger and fixtures. `node_modules` is symlinked instead of copied, the
 * caller's `dist` is deliberately left behind (that is the variable under test), and no VCS
 * metadata is inherited at all - the copy builds its own throwaway repository below.
 */
function measurementCopy(name: string): string {
  const root = workspace(SANDBOX, name);
  cpSync(REPO_ROOT, root, {
    recursive: true,
    filter: (source) => {
      const rel = relative(REPO_ROOT, source);
      if (rel === "") return true;
      const top = rel.split(sep)[0] ?? "";
      if (NOT_INHERITED.has(top)) return false;
      // Never inherit the caller's `.git`. Its shape is not ours to assume: in a linked
      // worktree it is a pointer file, in a normal checkout it is a directory holding the
      // whole object store. Copying that directory drags the repository along, and a filter
      // that keeps only the top entry leaves an empty `.git` behind - git then refuses the
      // copy, the anchor becomes unresolvable, and the diff silently degrades to `skipped`.
      // Dropping git here also keeps the copy from inheriting whatever repository happens to
      // enclose the scratch directory, so the anchor cannot come from the environment.
      if (top === ".git") return false;
      return true;
    },
  });
  // The copy's only VCS requirement is `git show <BASE_REF>:<path>`: baseline.mjs reads the
  // committed ledger at the anchor commit. A repository with one fetched tip satisfies
  // exactly that, and building it here makes the copy independent of how the caller was
  // checked out. The fetch carries every object reachable from this repository's HEAD, which
  // includes the reviewed base (an ancestor of this lane's tip) whether the source path is a
  // worktree or a normal checkout. A genuinely absent base stays absent, and the guard then
  // reports BASELINE_ANCHOR_UNAVAILABLE by name instead of comparing the ledger with itself.
  rmSync(join(root, ".git"), { recursive: true, force: true });
  git(root, ["init", "-q"]);
  git(root, ["fetch", "-q", "--no-tags", REPO_ROOT, "HEAD"]);
  git(root, ["update-ref", "refs/heads/measurement", "FETCH_HEAD"]);
  // The pre-release anchor is not reachable from HEAD in the generated public tree; bring
  // it in as a local object the way CI's fetch-depth: 0 checkout carries the base commit.
  // A CI-provided anchor is a full commit sha from history and rides along with HEAD.
  if (BASE_REF.startsWith("refs/anchors/")) git(root, ["fetch", "-q", "--no-tags", REPO_ROOT, `${BASE_REF}:${BASE_REF}`]);
  symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"), "dir");
  return root;
}

/** Run git in `root`. A failure here breaks the copy's premise, so it throws - never warns. */
function git(root: string, args: readonly string[]): void {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.error !== undefined) throw new Error(`git ${args.join(" ")} in ${root} could not start: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} in ${root} failed (exit ${String(result.status)}): ${(result.stderr ?? "").trim()}`);
  }
}

/** Patch the copy's ledger manifest as a reviewer would, without touching the repository. */
function patchManifest(root: string, patch: (manifest: Record<string, unknown>) => void): void {
  const file = join(root, "config", "export-surface", "manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  patch(manifest);
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

function run(root: string, reportName: string) {
  return runEntry({
    root,
    reportPath: join(root, reportName),
    env: { PWS_EXPORT_BASELINE_REF: BASE_REF },
  });
}

test("A/B: a dist-present and a dist-absent start converge on one census after the same preparation", () => {
  const root = measurementCopy("ab");
  assert.equal(existsSync(join(root, "dist")), false, "the copy must start without the caller's build output");

  // Start A: no dist at all. The entry must build it before measuring.
  const first = run(root, "ab-a.json");
  const reportA = expectReport(first);
  assert.equal(reportA.census.build.status, "prepared", "the entry must prepare the measurement tree before the census");
  assert.equal(reportA.census.build.prepared, true);
  assert.equal(reportA.census.build.exitCode, 0);
  assert.equal(reportA.census.build.cleanProbeRemoved, true, "mode=clean-build is proven by the removed probe, not asserted");
  assert.equal(existsSync(join(root, "dist", "index.js")), true, "the canonical build produced the published target");

  // Start B: dist present (the state start A left behind). Same preparation, same result.
  const second = run(root, "ab-b.json");
  const reportB = expectReport(second);

  for (const profile of PROFILES) {
    // The reproducible identity of a measurement is the sorted population digest, not the
    // byte order of knip's stdout (see report.mjs: "rawSha256 records the raw knip stdout,
    // whose byte order is unstable"). This is measured on the real repository: the default
    // profile happens to be byte-stable, production is not, so the byte digest is compared
    // as provenance and the population digest is the assertion.
    assert.equal(reportB.census.runs[profile]?.findingsSha256, reportA.census.runs[profile]?.findingsSha256, `${profile} population digest depends on the starting state`);
    assert.equal(reportB.census.runs[profile]?.findings, reportA.census.runs[profile]?.findings, `${profile} finding count depends on the starting state`);
    assert.deepEqual(
      perProfileIdentities(reportB, profile),
      perProfileIdentities(reportA, profile),
      `${profile}: the same population must be measured from either start (this is what makes an unstable raw byte order harmless)`,
    );
  }
  assert.deepEqual(
    reportB.census.findings.map((finding) => `${finding.identity}#${[...finding.profiles].sort().join("+")}`),
    reportA.census.findings.map((finding) => `${finding.identity}#${[...finding.profiles].sort().join("+")}`),
    "identities and profiles must be identical across the two starts",
  );
  // Byte-level provenance is deliberately not an equality assertion: knip's issue order is
  // unstable (measured on the production profile), and ADR #89 section 5 defines
  // reproducibility on the sorted population, which is asserted above.
  assert.deepEqual(reportB.summary, reportA.summary, "classification results must be identical across the two starts");
  assert.deepEqual(offenders(reportB), offenders(reportA));
  assert.equal(reportA.diff.status, "applied", `the frozen ledger must classify the prepared census: ${reportA.diff.reason}`);
  assert.deepEqual(offenders(reportA), [], "the prepared tree must match the frozen ledger");
  assert.equal(first.status, 0);
  assert.equal(second.status, 0);
});

test("negative control: a skipped preparation is refused by name and the diff is skipped", () => {
  const root = measurementCopy("skipped");
  rmSync(join(root, "dist"), { recursive: true, force: true });
  // The declared build "runs" (it even cleans the output directory) but never produces the
  // required state: the guard must not fall back to whatever the caller had, and must not
  // classify either population.
  patchManifest(root, (manifest) => {
    (manifest.censusBuild as Record<string, unknown>).command = [
      process.execPath,
      "-e",
      "require('node:fs').rmSync('dist',{recursive:true,force:true});",
    ];
  });

  const result = run(root, "skipped.json");
  const report = expectReport(result);
  const refused = diagnosticsFor(report, "CENSUS_BUILD_STATE_UNAVAILABLE");
  assert.equal(refused.length, 1, `expected exactly one build-state refusal, got ${codes(report).join(",")}`);
  assert.deepEqual(refused[0]?.missing, ["dist/index.js", "dist/contracts/index.js"], "the refusal names the required outputs that never appeared");
  assert.equal(report.diff.status, "skipped");
  assert.equal(report.census.findings.length, 0, "an unprepared tree is a measurement that was never taken, not a 57 or a 75");
  assert.equal(result.status, 1);
});

test("negative control: a build that reuses the output directory does not count as a clean build", () => {
  const root = measurementCopy("reused");
  // The command creates the required files but never removes dist, so the guard's clean
  // probe survives: "prepared" cannot mean "the caller happened to have the files".
  patchManifest(root, (manifest) => {
    (manifest.censusBuild as Record<string, unknown>).command = [
      process.execPath,
      "-e",
      "const fs=require('node:fs');fs.mkdirSync('dist/contracts',{recursive:true});fs.writeFileSync('dist/index.js','export{};');fs.writeFileSync('dist/contracts/index.js','export{};');",
    ];
  });

  const result = run(root, "reused.json");
  const report = expectReport(result);
  const refused = diagnosticsFor(report, "CENSUS_BUILD_STATE_UNAVAILABLE");
  assert.equal(refused.length, 1, `expected the clean-build rule to refuse, got ${codes(report).join(",")}`);
  assert.match(String(refused[0]?.message), /did not remove its output directory/u, "the refusal names the rule it broke");
  assert.equal(report.diff.status, "skipped");
  assert.equal(result.status, 1);
});

test("negative control: a failing canonical build closes the census instead of classifying a partial tree", () => {
  const root = measurementCopy("failed");
  // A syntax error under src/ makes tsc fail; nothing in the ledger's bound inputs moves,
  // so the only possible refusal is the build state.
  writeText(root, "src/zz-break-the-build.ts", "export const broken = ;\n");

  const result = run(root, "failed.json");
  const report = expectReport(result);
  const refused = diagnosticsFor(report, "CENSUS_BUILD_STATE_UNAVAILABLE");
  assert.equal(refused.length, 1, `expected a build refusal, got ${codes(report).join(",")}`);
  assert.notEqual(refused[0]?.exitCode, 0, "the refusal carries the real exit status of the declared build");
  assert.equal(report.diff.status, "skipped");
  assert.equal(report.census.findings.length, 0);
  assert.equal(result.status, 1);
});

test("a ledger that does not declare a build contract can neither prepare nor classify", () => {
  const root = workspace(SANDBOX, "no-contract");
  writeProject(root);
  writeRegistry(root, { shardLines: { "baseline/01-core.jsonl": [baselineLine("exports:src/probe.ts#probeExport")] } });
  patchManifest(root, (manifest) => {
    delete manifest.censusBuild;
  });

  const result = run(root, "no-contract.json");
  const report = expectReport(result);
  assert.ok(codes(report).includes("REGISTRY_SCHEMA_INVALID"), `the missing contract must be a schema error, got ${codes(report).join(",")}`);
  assert.equal(report.census.build.status, "unavailable");
  assert.equal(report.diff.status, "skipped");
  assert.equal(result.status, 1);
});

test("the preparation contract is part of the command fingerprint, so editing it invalidates the ledger", () => {
  const root = workspace(SANDBOX, "fingerprint");
  writeProject(root);
  writeRegistry(root);
  const replayDir = writeReplay(root);
  // The argv still builds, but it is not the argv the ledger signed: the classification
  // must stop with CENSUS_INPUT_CHANGED instead of describing a differently prepared tree.
  patchManifest(root, (manifest) => {
    (manifest.censusBuild as Record<string, unknown>).command = ["npm", "run", "build", "--silent"];
  });

  const result = runEntry({
    root,
    reportPath: join(root, "fingerprint.json"),
    extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"],
  });
  const report = expectReport(result);
  assert.ok(codes(report).includes("CENSUS_INPUT_CHANGED"), `expected the build contract to be fingerprinted, got ${codes(report).join(",")}`);
  assert.equal(report.fingerprint.ok, false);
  assert.equal(report.diff.status, "skipped");
});

test("the fixture contract declares the same shape the production ledger declares", () => {
  // A fixture that quietly declared a weaker contract would let the teeth above pass while
  // the production ledger drifted; both sides are read from their real files here.
  const production = JSON.parse(readFileSync(join(REPO_ROOT, "config", "export-surface", "manifest.json"), "utf8")) as {
    censusBuild: Record<string, unknown>;
  };
  const fixture = censusBuild();
  assert.deepEqual(Object.keys(production.censusBuild).sort(), Object.keys(fixture).sort(), "the two contracts must carry the same fields");
  assert.equal(production.censusBuild.mode, fixture.mode);
  assert.equal(production.censusBuild.outputDir, fixture.outputDir);
  assert.equal(production.censusBuild.command, "command" in production.censusBuild ? production.censusBuild.command : undefined);
});

/** The population a single profile measured, derived from the merged findings. */
function perProfileIdentities(
  report: { readonly census: { readonly findings: readonly { identity: string; profiles: readonly string[] }[] } },
  profile: string,
): string[] {
  return report.census.findings
    .filter((finding) => finding.profiles.includes(profile))
    .map((finding) => finding.identity)
    .sort();
}

/** Diagnostics as comparable tokens, so an unexpected code shows up as itself. */
function offenders(report: { diagnostics: readonly { code: string; identity?: string; where?: string; input?: string }[] }): string[] {
  return report.diagnostics.map((item) => `${item.code}:${item.identity ?? item.where ?? item.input ?? ""}`);
}
