import test, { after } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import {
  FIXTURE_BUILD_SCRIPT,
  KNIP_BIN,
  REPO_ROOT,
  cleanup,
  codes,
  expectReport,
  findingsByModule,
  makeSandboxRoot,
  materialise,
  runEntry,
  runEntryRaw,
  workspace,
  writeText,
} from "../fixtures/export-surface/harness.ts";
import { baselineLine, contractEntry, writeRegistry } from "../fixtures/export-surface/ledger.ts";

/**
 * Production-shape control (pi-workflow-simulator#91, acceptance: "公开入口与生产同形").
 *
 * Everything else in this suite replays captured knip output so the teeth stay fast and
 * deterministic. This file is the opposite: it materialises the `*.ts.txt` fixture tree
 * into scratch space and lets the **real** local knip (6.44.2) measure it through the
 * public entry. The fixture is nested four directories deep on purpose - the same depth
 * as the repository's own three-level-deep `src` modules - and every file is reachable from an
 * entry, because an unreachable file is reported as an unused *file* and would hide the
 * export findings this test exists to observe.
 *
 * The two profiles do not carry equal weight here and the test says so instead of
 * pretending: on a fixture tree without `node_modules`, knip's production mode reports
 * no export findings at all (measured, reproducible). The production-profile teeth are
 * driven by captured real output in the other files; this file proves the *live*
 * subprocess path, the live JSON shape and the live contract-surface classification.
 */
const SANDBOX = makeSandboxRoot("export-surface-live");
after(() => cleanup(SANDBOX));

const LIVE_FILES = [
  "package.json.txt",
  "tsconfig.build.json.txt",
  "tsconfig.json.txt",
  "knip.json.txt",
  "src/index.ts.txt",
  "src/main.ts.txt",
  "src/alpha/deep/nest/used.ts.txt",
  "src/alpha/deep/nest/types.ts.txt",
  "src/contracts/index.ts.txt",
  "src/contracts/shape.ts.txt",
] as const;

function materialiseLiveProject(root: string): void {
  for (const fixture of LIVE_FILES) {
    materialise(join("live-project", fixture), fixture.slice(0, -".txt".length), root);
  }
  // #100: the ledger declares a canonical clean build, so the measured tree must be able to
  // run it. Without the script the guard refuses by name (CENSUS_BUILD_STATE_UNAVAILABLE)
  // and measures nothing, which is the correct behaviour and would hide this control.
  writeText(root, "build.mjs", FIXTURE_BUILD_SCRIPT);
}

test("the real local knip measures the nested fixture tree through the public entry", () => {
  const root = workspace(SANDBOX, "live-project");
  materialiseLiveProject(root);
  writeRegistry(root);

  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--knip-bin", KNIP_BIN] });
  const report = expectReport(run);

  assert.equal(report.census.source, "live", "this control must not replay captured output");
  assert.equal(report.census.knipVersion, "6.44.2");
  assert.equal(report.census.knipVersionSource, "detected");
  assert.equal(report.census.runs.default?.status, "measured");
  assert.equal(report.census.runs.production?.status, "measured", "the production profile must be executed, even when it is empty");
  assert.equal(report.census.runs.default?.findings, 6);

  assert.deepEqual(
    report.census.findings.map((finding) => finding.identity),
    [
      "exports:src/alpha/deep/nest/used.ts#orphanHelper",
      "exports:src/contracts/index.ts#shapeVersion",
      "exports:src/contracts/shape.ts#shapeVersion",
      "types:src/alpha/deep/nest/types.ts#OrphanShape",
      "types:src/contracts/index.ts#ContractShape",
      "types:src/contracts/shape.ts#ContractShape",
    ],
  );
});

test("a live finding under the published contract surface is a contract expansion, not a new finding", () => {
  const root = workspace(SANDBOX, "live-contract");
  materialiseLiveProject(root);
  writeRegistry(root);
  const run = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--knip-bin", KNIP_BIN] });
  const report = expectReport(run);

  const contractFindings = findingsByModule(report, "src/contracts/");
  assert.equal(contractFindings.length, 4);
  for (const finding of contractFindings) {
    assert.equal(finding.classification, "contract-expansion", `${finding.identity} must need contract evidence`);
  }
  const internal = findingsByModule(report, "src/alpha/");
  assert.equal(internal.length, 2);
  for (const finding of internal) assert.equal(finding.classification, "new");

  assert.equal(report.summary.contractExpansion, 4);
  assert.equal(report.summary.newFindings, 2);
  assert.equal(report.summary.byCode.CONTRACT_SURFACE_EXPANSION, 4);
  assert.equal(report.summary.byCode.NEW_FINDING, 2);
  // The console states the whole population and points at the report - never a slice.
  assert.match(run.stdout, /diagnostics: 6 \(all listed in the report\)/u);
  assert.ok(run.stdout.includes(`report: ${join(root, "report.json")}`), "the console must name the full report path");
});

test("the real knip population can be frozen and then passes clean, byte for byte", () => {
  const root = workspace(SANDBOX, "live-freeze");
  materialiseLiveProject(root);
  writeRegistry(root);
  const unfrozen = expectReport(runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--knip-bin", KNIP_BIN] }));
  assert.equal(unfrozen.summary.findingsTotal, 6);

  writeRegistry(root, {
    contractEntries: unfrozen.census.findings
      .filter((finding) => finding.module.startsWith("src/contracts/"))
      .map((finding) => contractEntry(finding.identity, { evidence: ["package.json#exports[./contracts]"] })),
    shardLines: {
      "baseline/01-core.jsonl": unfrozen.census.findings
        .filter((finding) => !finding.module.startsWith("src/contracts/"))
        .map((finding) => baselineLine(finding.identity, { profiles: [...finding.profiles] })),
    },
  });

  const first = runEntry({ root, reportPath: join(root, "clean.json"), extraArgs: ["--knip-bin", KNIP_BIN] });
  const firstReport = expectReport(first);
  assert.deepEqual(codes(firstReport), []);
  assert.equal(first.status, 0);
  assert.match(first.stdout, /findings: actionable 2 · legal 4/u);

  const second = runEntry({ root, reportPath: join(root, "clean.json"), extraArgs: ["--knip-bin", KNIP_BIN] });
  const secondReport = expectReport(second);
  assert.equal(second.status, 0);
  // Live knip stdout is order-unstable (measured on the real repository), so the
  // reproducible identity of a measurement is the sorted population, not its bytes.
  assert.equal(secondReport.census.runs.default?.findingsSha256, firstReport.census.runs.default?.findingsSha256);
  assert.deepEqual(
    secondReport.census.findings.map((finding) => finding.identity),
    firstReport.census.findings.map((finding) => finding.identity),
  );
});

test("the entry refuses an unknown option with a usage error instead of measuring nothing", () => {
  const result = runEntryRaw(["--root", REPO_ROOT, "--bogus", "x"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown option: --bogus/u);
  assert.match(result.stderr, /usage: node scripts\/check-export-surface\.mjs/u);
});
