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
import { baselineLine, contractEntry, reanchorLine, writeRegistry } from "../fixtures/export-surface/ledger.ts";

/**
 * Ratchet teeth (pi-workflow-simulator#91; ADR #89 section 4, teeth 1-4 and 9).
 *
 * The ledger may only shrink. These tests pin the four things that decide whether that
 * sentence means anything: a new identity is named, a profile that spreads is named, a
 * baseline line that no longer matches is named, and a rename is only legal as a
 * one-to-one reanchor. The last test is the positive control: a frozen ledger over the
 * real knip reports passes, twice, with identical output.
 */
const SANDBOX = makeSandboxRoot("export-surface-ratchet");
after(() => cleanup(SANDBOX));

const GADGET = "exports:src/alpha/old.ts#gadget";
const GADGET_MOVED = "exports:src/beta/new.ts#gadget";
const SPRING = "exports:src/alpha/old.ts#spring";

function report(entries: readonly unknown[]): string {
  return JSON.stringify({ issues: entries });
}

function exportsFinding(file: string, name: string): unknown {
  return { file, exports: [{ name, line: 1, col: 14, pos: 10 }] };
}

interface Scenario {
  readonly root: string;
  readonly replayDir: string;
}

function scenario(name: string, defaultEntries: readonly unknown[], productionEntries: readonly unknown[] = []): Scenario {
  const root = workspace(SANDBOX, name);
  writeProject(root);
  const replayDir = writeReplay(root, { default: report(defaultEntries), production: report(productionEntries) });
  return { root, replayDir };
}

function run(caseValue: Scenario) {
  return runEntry({
    root: caseValue.root,
    reportPath: join(caseValue.root, "report.json"),
    extraArgs: ["--replay", caseValue.replayDir, "--knip-version", "6.44.2"],
  });
}

test("a new identity is NEW_FINDING and the diagnostic names the identity and its profile", () => {
  const caseValue = scenario("new-finding", [exportsFinding("src/alpha/old.ts", "gadget")]);
  writeRegistry(caseValue.root);
  const reportOut = expectReport(run(caseValue));
  assert.deepEqual(codes(reportOut), ["NEW_FINDING"]);
  const finding = diagnosticsFor(reportOut, "NEW_FINDING")[0];
  assert.equal(finding?.identity, GADGET);
  assert.deepEqual(finding?.profiles, ["default"]);
  assert.equal(finding?.module, "src/alpha/old.ts");
  assert.equal(finding?.symbol, "gadget");
  assert.equal(reportOut.summary.newFindings, 1);
});

test("a declared identity that spreads into production is NEW_PROFILE, never NEW_FINDING", () => {
  const caseValue = scenario("new-profile", [exportsFinding("src/alpha/old.ts", "gadget")], [exportsFinding("src/alpha/old.ts", "gadget")]);
  writeRegistry(caseValue.root, { shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET, { profiles: ["default"] })] } });
  const reportOut = expectReport(run(caseValue));
  assert.deepEqual(codes(reportOut), ["NEW_PROFILE"], "profile expansion must not be reported as a new identity");
  const expanded = diagnosticsFor(reportOut, "NEW_PROFILE")[0];
  assert.equal(expanded?.identity, GADGET);
  assert.deepEqual(expanded?.profiles, ["production"]);
  assert.deepEqual(expanded?.declared, ["default"]);
  assert.equal(expanded?.classification, "actionable");
  assert.equal(reportOut.summary.newProfile, 1);
  assert.equal(reportOut.summary.newFindings, 0);
});

test("deleting a baseline line while the finding remains is an ungoverned finding, not a saving", () => {
  const caseValue = scenario("baseline-deleted", [exportsFinding("src/alpha/old.ts", "gadget")]);
  writeRegistry(caseValue.root);
  const reportOut = expectReport(run(caseValue));
  assert.equal(reportOut.summary.actionable, 0);
  assert.equal(reportOut.summary.newFindings, 1);
  assert.equal(reportOut.summary.byCode.STALE_BASELINE, undefined);
  assert.equal(diagnosticsFor(reportOut, "NEW_FINDING")[0]?.identity, GADGET);
});

test("keeping a baseline line after the finding disappeared is STALE_BASELINE naming the line", () => {
  const caseValue = scenario("baseline-stale", []);
  writeRegistry(caseValue.root, { shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET)] } });
  const reportOut = expectReport(run(caseValue));
  assert.deepEqual(codes(reportOut), ["STALE_BASELINE"]);
  const stale = diagnosticsFor(reportOut, "STALE_BASELINE")[0];
  assert.equal(stale?.identity, GADGET);
  assert.equal(stale?.where, "baseline/01-core.jsonl:1");
  assert.equal(reportOut.summary.actionable, 0);
});

test("a rename without a reanchor fails on both sides: the old line is stale and the new identity is new", () => {
  const caseValue = scenario("rename-without-reanchor", [exportsFinding("src/beta/new.ts", "gadget")]);
  writeRegistry(caseValue.root, { shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET)] } });
  const reportOut = expectReport(run(caseValue));
  assert.deepEqual(codes(reportOut), ["NEW_FINDING", "STALE_BASELINE"]);
  assert.equal(diagnosticsFor(reportOut, "STALE_BASELINE")[0]?.identity, GADGET);
  assert.equal(diagnosticsFor(reportOut, "NEW_FINDING")[0]?.identity, GADGET_MOVED);
});

test("a legal reanchor keeps the ledger net-neutral, and the accounting is observable", () => {
  // ADR #89 section 4: a reanchor is quantity-neutral and any net increase fails. Without a
  // post-reanchor observation surface that invariant is unwitnessable: dropping the source
  // record and keeping it look exactly alike from the verdict alone (measured: the
  // source-drop mutation left every delivered guard green). So this pins the accounting,
  // not just the number of diagnostics.
  const caseValue = scenario("reanchor-accounting", [exportsFinding("src/beta/new.ts", "gadget")]);
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET, { profiles: ["default"] })] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED)],
  });
  const reportOut = expectReport(run(caseValue));
  assert.deepEqual(codes(reportOut), [], "a legal one-to-one reanchor stays clean");
  assert.deepEqual(
    reportOut.registry.reanchor,
    { baselineBefore: 1, baselineAfter: 1, applied: 1 },
    "the post-reanchor ledger must be net-neutral and observable (source dropped, target added)",
  );
});

test("a legal one-to-one reanchor is a clean pass and keeps the debt counted as actionable", () => {
  const caseValue = scenario("reanchor-legal", [exportsFinding("src/beta/new.ts", "gadget")]);
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET, { profiles: ["default"] })] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED)],
  });
  const reportOut = expectReport(run(caseValue));
  assert.deepEqual(codes(reportOut), []);
  assert.equal(reportOut.summary.actionable, 1);
  assert.equal(reportOut.census.findings[0]?.classification, "actionable");
});

test("a reanchor chain that was not normalised is REANCHOR_INVALID", () => {
  const third = "exports:src/gamma/last.ts#gadget";
  const caseValue = scenario("reanchor-chain", [exportsFinding("src/gamma/last.ts", "gadget")]);
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET), baselineLine(GADGET_MOVED)] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED), reanchorLine(GADGET_MOVED, third)],
  });
  const reportOut = expectReport(run(caseValue));
  assert.ok(diagnosticsFor(reportOut, "REANCHOR_INVALID").some((item) => item.message.includes("not normalised")));
});

test("a reanchor cycle is REANCHOR_INVALID", () => {
  const caseValue = scenario("reanchor-cycle", []);
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET), baselineLine(GADGET_MOVED)] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED), reanchorLine(GADGET_MOVED, GADGET)],
  });
  const reportOut = expectReport(run(caseValue));
  assert.ok(
    diagnosticsFor(reportOut, "REANCHOR_INVALID").some((item) => item.message.includes("cycle") || item.message.includes("not normalised")),
  );
});

test("many identities reanchored onto one target is REANCHOR_INVALID (many-to-one)", () => {
  const caseValue = scenario("reanchor-many-to-one", [exportsFinding("src/beta/new.ts", "gadget")]);
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET), baselineLine(SPRING)] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED), reanchorLine(SPRING, GADGET_MOVED)],
  });
  const reportOut = expectReport(run(caseValue));
  assert.ok(
    diagnosticsFor(reportOut, "REANCHOR_INVALID").some((item) => item.message.includes("more than one identity is reanchored to the same target")),
  );
});

test("one identity reanchored onto two targets is REANCHOR_INVALID (one-to-many)", () => {
  const other = "exports:src/beta/other.ts#gadget";
  const caseValue = scenario("reanchor-one-to-many", [exportsFinding("src/beta/new.ts", "gadget"), exportsFinding("src/beta/other.ts", "gadget")]);
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET)] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED), reanchorLine(GADGET, other)],
  });
  const reportOut = expectReport(run(caseValue));
  assert.ok(diagnosticsFor(reportOut, "REANCHOR_INVALID").some((item) => item.message.includes("reanchored to more than one target")));
});

test("a reanchor that claims a move while the old identity is still reported is REANCHOR_OLD_PRESENT", () => {
  const caseValue = scenario("reanchor-old-present", [
    exportsFinding("src/alpha/old.ts", "gadget"),
    exportsFinding("src/beta/new.ts", "gadget"),
  ]);
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET)] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED)],
  });
  const reportOut = expectReport(run(caseValue));
  assert.deepEqual(codes(reportOut), ["NEW_FINDING", "REANCHOR_OLD_PRESENT"]);
  assert.equal(diagnosticsFor(reportOut, "REANCHOR_OLD_PRESENT")[0]?.identity, GADGET);
});

test("a reanchor that claims a move to an unreported identity is REANCHOR_NEW_ABSENT", () => {
  const caseValue = scenario("reanchor-new-absent", []);
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET)] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED)],
  });
  const reportOut = expectReport(run(caseValue));
  assert.deepEqual(codes(reportOut), ["REANCHOR_NEW_ABSENT"]);
  assert.equal(diagnosticsFor(reportOut, "REANCHOR_NEW_ABSENT")[0]?.identity, GADGET_MOVED);
});

test("a reanchor that would widen the reviewed profile is REANCHOR_PROFILE_EXPANSION", () => {
  const caseValue = scenario(
    "reanchor-profile-expansion",
    [exportsFinding("src/beta/new.ts", "gadget")],
    [exportsFinding("src/beta/new.ts", "gadget")],
  );
  writeRegistry(caseValue.root, {
    shardLines: { "baseline/01-core.jsonl": [baselineLine(GADGET, { profiles: ["default"] })] },
    reanchorLines: [reanchorLine(GADGET, GADGET_MOVED)],
  });
  const reportOut = expectReport(run(caseValue));
  // A rejected reanchor leaves the target undeclared, so the new identity is also new:
  // both halves of the failed claim are named instead of the move being half-applied.
  assert.deepEqual(codes(reportOut), ["NEW_FINDING", "REANCHOR_PROFILE_EXPANSION"]);
  assert.deepEqual(diagnosticsFor(reportOut, "REANCHOR_PROFILE_EXPANSION")[0]?.profiles, ["production"]);
});

test("a frozen ledger over the real knip reports is a clean pass, twice, byte for byte", () => {
  const root = workspace(SANDBOX, "clean-pass");
  writeProject(root);
  const replayDir = writeReplay(root);
  writeRegistry(root);
  const first = runEntry({ root, reportPath: join(root, "report.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const unfrozen = expectReport(first);
  assert.deepEqual(codes(unfrozen), ["CONTRACT_SURFACE_EXPANSION", "NEW_FINDING"], "the population must be enumerated before it can be frozen");

  // Freeze exactly what the census reported - the act S1 performs, done here on the
  // real knip output so the positive control is not a hand-written toy population.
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

  const clean = runEntry({ root, reportPath: join(root, "clean-a.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const cleanReport = expectReport(clean);
  assert.deepEqual(codes(cleanReport), []);
  assert.equal(clean.status, 0);
  assert.equal(cleanReport.summary.findingsTotal, unfrozen.summary.findingsTotal);
  assert.equal(cleanReport.summary.legal + cleanReport.summary.actionable, unfrozen.summary.findingsTotal);

  const repeat = runEntry({ root, reportPath: join(root, "clean-b.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  assert.equal(repeat.status, clean.status);
  assert.equal(
    clean.reportText.replaceAll("clean-a.json", "clean.json"),
    repeat.reportText.replaceAll("clean-b.json", "clean.json"),
    "two runs over the same inputs must be byte-identical",
  );
});
