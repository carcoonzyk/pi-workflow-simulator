import test, { after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  FIXTURES,
  cleanup,
  codes,
  diagnosticsFor,
  expectReport,
  makeSandboxRoot,
  readText,
  runEntry,
  workspace,
  writeProject,
  writeReplay,
} from "../fixtures/export-surface/harness.ts";
import { writeRegistry } from "../fixtures/export-surface/ledger.ts";

/**
 * Census teeth (pi-workflow-simulator#91; ADR #89 sections 1, 5 and 6, teeth 7-9).
 *
 * The census is where a guard either measures or lies. These tests pin the three ways
 * it must refuse to lie: a profile that never ran, a report that does not parse, and an
 * input that moved under a frozen ledger. They also pin that a failure in `default`
 * never removes the `production` measurement, and that a finding at the very end of the
 * report is as visible as the first one.
 */
const SANDBOX = makeSandboxRoot("export-surface-census");
after(() => cleanup(SANDBOX));

interface FakeRun {
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
}

interface FakeSpec {
  readonly version?: string;
  readonly profiles: Readonly<Record<string, FakeRun>>;
}

interface FakeKnip {
  readonly bin: string;
  readonly env: Record<string, string>;
  readonly invocations: () => string[];
}

/** Materialise the fixture fake knip and point it at one scenario. */
function fakeKnip(root: string, spec: FakeSpec): FakeKnip {
  const dir = join(root, "fake-knip");
  mkdirSync(dir, { recursive: true });
  const bin = join(dir, "knip.mjs");
  writeFileSync(bin, readText(join(FIXTURES, "fake-knip", "cli.mjs.txt")));
  chmodSync(bin, 0o755);
  const specPath = join(dir, "spec.json");
  writeFileSync(specPath, JSON.stringify(spec));
  const logPath = join(dir, "invocations.log");
  writeFileSync(logPath, "");
  return {
    bin,
    env: { PWS_FAKE_KNIP_SPEC: specPath, PWS_FAKE_KNIP_LOG: logPath },
    invocations: () => readText(logPath).split("\n").filter((line) => line.length > 0),
  };
}

function issues(entries: readonly unknown[]): string {
  return JSON.stringify({ issues: entries });
}

test("both profiles are measured even when the default profile already failed", () => {
  const root = workspace(SANDBOX, "no-short-circuit");
  writeProject(root);
  writeRegistry(root);
  const fake = fakeKnip(root, {
    profiles: {
      default: { exitCode: 1, stdout: issues([{ file: "src/alpha.ts", exports: [{ name: "alphaOrphan", line: 4, col: 14, pos: 90 }] }]) },
      production: { exitCode: 1, stdout: issues([{ file: "src/beta.ts", types: [{ name: "BetaOrphan", line: 9, col: 18, pos: 220 }] }]) },
    },
  });
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--knip-bin", fake.bin], env: fake.env });
  const report = expectReport(run);

  // The observable proof that no short-circuit happened: knip was asked twice.
  assert.deepEqual(
    fake.invocations().map((line) => line.split(" ")[0]),
    ["default", "production"],
    "the entry must run both profiles even though default already reported a violation",
  );
  assert.equal(report.census.runs.default?.status, "measured");
  assert.equal(report.census.runs.production?.status, "measured");
  assert.equal(report.census.runs.production?.findings, 1);
  assert.deepEqual(report.census.runs.production?.exitCode, 1);
  assert.equal(report.summary.findingsTotal, 2);
  assert.deepEqual(codes(report), ["NEW_FINDING"]);
  assert.equal(run.status, 1);
});

test("an unparseable default report does not stop the production profile from being measured", () => {
  const root = workspace(SANDBOX, "corrupt-default");
  writeProject(root);
  writeRegistry(root);
  const fake = fakeKnip(root, {
    profiles: {
      default: { exitCode: 1, stdout: "knip exploded: this is not JSON" },
      production: { exitCode: 1, stdout: issues([{ file: "src/beta.ts", exports: [{ name: "betaOrphan", line: 2, col: 14, pos: 40 }] }]) },
    },
  });
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--knip-bin", fake.bin], env: fake.env });
  const report = expectReport(run);

  assert.deepEqual(fake.invocations().map((line) => line.split(" ")[0]), ["default", "production"]);
  assert.equal(report.census.runs.default?.status, "unparsed");
  assert.equal(report.census.runs.production?.status, "measured");
  assert.equal(report.census.runs.production?.findings, 1);
  assert.ok(diagnosticsFor(report, "CENSUS_TOOL_FAILURE").some((item) => item.message.includes("stdout is not JSON")));
  // A partial population must not be diffed into a new-finding storm.
  assert.deepEqual(codes(report), ["CENSUS_TOOL_FAILURE"]);
  assert.equal(report.diff.status, "skipped");
  assert.equal(run.status, 1);
});

test("the last finding of the last file is reported, so no first-N slice can pass", () => {
  const root = workspace(SANDBOX, "last-finding");
  writeProject(root);
  writeRegistry(root);
  const entries: unknown[] = [];
  for (let index = 0; index < 45; index += 1) {
    const group = `g${String(index).padStart(3, "0")}`;
    entries.push({
      file: `src/${group}/file.ts`,
      exports: [{ name: `orphan${group}`, line: 1, col: 14, pos: 10 + index }],
      types: [{ name: `Shape${group}`, line: 2, col: 18, pos: 60 + index }],
      nsExports: [{ namespace: "barrel", name: `ns${group}`, line: 3, col: 10, pos: 90 + index }],
    });
  }
  entries.push({ file: "src/zzz/last.ts", exports: [{ name: "ZzzLastZ", line: 77, col: 14, pos: 9999 }] });
  const replayDir = writeReplay(root, { default: issues(entries), production: issues([]) });
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const report = expectReport(run);

  assert.equal(report.summary.findingsTotal, 136, "every finding in both profiles must reach the report");
  assert.equal(report.summary.diagnosticsTotal, 136, "every finding must produce its own diagnostic");
  assert.equal(report.summary.byCode.NEW_FINDING, 136);
  const last = report.census.findings.find((finding) => finding.identity === "exports:src/zzz/last.ts#ZzzLastZ");
  assert.ok(last !== undefined, "the positionally last finding must be present");
  assert.deepEqual(last.profiles, ["default"]);
  assert.equal(last.positions.default?.line, 77);
  const lastDiagnostic = diagnosticsFor(report, "NEW_FINDING").find((item) => item.identity === "exports:src/zzz/last.ts#ZzzLastZ");
  assert.ok(lastDiagnostic !== undefined, "the last finding must be named, not just counted");
});

test("a knip binary that cannot be executed is a named tool failure, never zero findings", () => {
  const root = workspace(SANDBOX, "missing-knip");
  writeProject(root);
  writeRegistry(root);
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--knip-bin", join(root, "absent", "knip")] });
  const report = expectReport(run);

  const failures = diagnosticsFor(report, "CENSUS_TOOL_FAILURE");
  assert.ok(failures.length > 0);
  assert.ok(failures.some((item) => item.message.includes("cannot execute")));
  assert.equal(report.census.runs.default?.status, "failed");
  assert.equal(report.census.runs.production?.status, "failed");
  assert.equal(report.summary.findingsTotal, 0);
  assert.equal(report.diff.status, "skipped", "an unmeasurable census must never be diffed as if it were empty");
  assert.equal(run.status, 1);
});

test("a replay report that is not JSON is a named tool failure", () => {
  const root = workspace(SANDBOX, "corrupt-replay");
  writeProject(root);
  writeRegistry(root);
  const replayDir = writeReplay(root, { default: "{ not json" });
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const report = expectReport(run);

  assert.ok(diagnosticsFor(report, "CENSUS_TOOL_FAILURE").some((item) => item.profile === "default" && item.message.includes("not JSON")));
  assert.equal(report.census.runs.default?.status, "unparsed");
  assert.equal(report.census.runs.production?.status, "measured");
  assert.equal(run.status, 1);
});

test("findings reported by a tool that exited 0 are a swallowed status, not a clean run", () => {
  const root = workspace(SANDBOX, "swallowed-status");
  writeProject(root);
  writeRegistry(root);
  const fake = fakeKnip(root, {
    profiles: {
      default: { exitCode: 0, stdout: issues([{ file: "src/alpha.ts", exports: [{ name: "alphaOrphan", line: 4, col: 14, pos: 90 }] }]) },
      production: { exitCode: 0, stdout: issues([]) },
    },
  });
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--knip-bin", fake.bin], env: fake.env });
  const report = expectReport(run);

  const swallowed = diagnosticsFor(report, "CENSUS_TOOL_FAILURE");
  assert.ok(swallowed.some((item) => item.message.includes("but exited 0")));
  assert.equal(report.diff.status, "skipped");
  assert.equal(run.status, 1);
});

test("a knip version that does not match the ledger is CENSUS_INPUT_CHANGED, not a new-finding storm", () => {
  const root = workspace(SANDBOX, "version-drift");
  writeProject(root);
  writeRegistry(root, { knipVersion: "6.44.1" });
  const replayDir = writeReplay(root);
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const report = expectReport(run);

  assert.deepEqual(codes(report), ["CENSUS_INPUT_CHANGED"]);
  const drift = diagnosticsFor(report, "CENSUS_INPUT_CHANGED").find((item) => item.message.includes("knip version"));
  assert.ok(drift !== undefined);
  assert.equal(drift.declared, "6.44.1");
  assert.equal(drift.actual, "6.44.2");
  assert.equal(report.diff.status, "skipped", "a drifted input must not be classified as new/fixed findings");
  assert.equal(report.summary.byCode.NEW_FINDING, undefined);
});

test("an input file whose bytes moved under a frozen ledger is CENSUS_INPUT_CHANGED", () => {
  const root = workspace(SANDBOX, "input-drift");
  writeProject(root);
  writeRegistry(root, { inputDigests: { "knip.json": "0".repeat(64) } });
  const replayDir = writeReplay(root);
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const report = expectReport(run);

  const drift = diagnosticsFor(report, "CENSUS_INPUT_CHANGED").find((item) => item.input === "knip.json");
  assert.ok(drift !== undefined, "the diagnostic must name the file that moved");
  assert.equal(report.diff.status, "skipped");
  assert.equal(run.status, 1);
});

test("a ledger that does not bind package.json/knip.json is refused instead of trusted", () => {
  const root = workspace(SANDBOX, "unbound-inputs");
  writeProject(root);
  writeRegistry(root, { inputFiles: ["package.json", "tsconfig.build.json"] });
  const replayDir = writeReplay(root);
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const report = expectReport(run);

  const unbound = diagnosticsFor(report, "CENSUS_INPUT_CHANGED").find((item) => item.input === "knip.json");
  assert.ok(unbound !== undefined, "a manifest that never bound knip.json must be named");
  assert.equal(report.fingerprint.ok, false);
  assert.equal(report.diff.status, "skipped");
});

test("knip's byte order is not part of the contract, but the sorted population is", () => {
  const root = workspace(SANDBOX, "order-instability");
  writeProject(root);
  writeRegistry(root);
  const alpha = { file: "src/alpha.ts", exports: [{ name: "alphaOrphan", line: 1, col: 14, pos: 10 }] };
  const beta = { file: "src/beta.ts", types: [{ name: "BetaOrphan", line: 2, col: 18, pos: 20 }] };
  const gamma = { file: "src/gamma.ts", exports: [{ name: "gammaOrphan", line: 3, col: 14, pos: 30 }] };
  const fake = fakeKnip(root, { profiles: { default: { exitCode: 1, stdout: issues([alpha, beta, gamma]) }, production: { exitCode: 0, stdout: issues([]) } } });
  const first = expectReport(runEntry({ root, reportPath: join(root, "a.json"), extraArgs: ["--knip-bin", fake.bin], env: fake.env }));

  // Same findings, different order: this is what the real tool does between runs.
  writeFileSync(join(root, "fake-knip", "spec.json"), JSON.stringify({ profiles: { default: { exitCode: 1, stdout: issues([gamma, alpha, beta]) }, production: { exitCode: 0, stdout: issues([]) } } }));
  const second = expectReport(runEntry({ root, reportPath: join(root, "b.json"), extraArgs: ["--knip-bin", fake.bin], env: fake.env }));

  assert.deepEqual(second.census.findings.map((finding) => finding.identity), first.census.findings.map((finding) => finding.identity));
  assert.equal(second.census.runs.default?.findingsSha256, first.census.runs.default?.findingsSha256);
  assert.notEqual(second.census.runs.default?.rawSha256, first.census.runs.default?.rawSha256, "the raw bytes really did differ");
});

test("two runs over the same inputs produce byte-identical reports and the same status", () => {
  const root = workspace(SANDBOX, "determinism");
  writeProject(root);
  writeRegistry(root);
  const replayDir = writeReplay(root);
  const first = runEntry({ root, reportPath: join(root, "report-a.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const second = runEntry({ root, reportPath: join(root, "report-b.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });

  assert.equal(first.status, second.status);
  assert.equal(first.reportText.replaceAll("report-a.json", "report.json"), second.reportText.replaceAll("report-b.json", "report.json"));
  assert.equal(expectReport(first).summary.findingsTotal, 21, "11 default + 13 production, 3 identities overlap");
  assert.deepEqual(codes(expectReport(first)), ["CONTRACT_SURFACE_EXPANSION", "NEW_FINDING"]);
});
