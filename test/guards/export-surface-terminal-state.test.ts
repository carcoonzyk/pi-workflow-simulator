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
import { contractEntry, writeRegistry } from "../fixtures/export-surface/ledger.ts";

/**
 * The terminal state of the actionable ledger (pi-workflow-simulator#95 fix round 2).
 *
 * The ticket's acceptance is "actionable = 0 with an empty, signed ledger". A live-repository
 * guard cannot assert that while the repository still carries debt, and asserting it as an
 * implication of the count/line equality (which the previous round did) is a tautology with no
 * discriminating power. So the acceptance is proved where it can be non-vacuous: on a real
 * public-entry run over an authored registry whose baseline is empty.
 *
 * Two directions, one file:
 *   - empty signed ledger + only audited contract findings  => rc 0, actionable 0, legal 1;
 *   - the same empty ledger + one unaudited export          => rc 1, NEW_FINDING names it.
 * The second leg is what stops "empty the ledger" from being a way to reach zero.
 *
 * Split out of export-surface-freeze.test.ts to keep that file under the 300-line house
 * standard (review round 1, N10).
 */
const SANDBOX = makeSandboxRoot("export-surface-terminal-state");
after(() => cleanup(SANDBOX));

const CONTRACT = "exports:src/contracts/preflight.ts#PREFLIGHT_CONTRACT_VERSION";
const EMPTY_CENSUS = JSON.stringify({ issues: [] });

function contractOnly(): string {
  return JSON.stringify({
    issues: [{ file: "src/contracts/preflight.ts", exports: [{ name: "PREFLIGHT_CONTRACT_VERSION", line: 1, col: 14, pos: 10 }] }],
  });
}

test("an empty, signed actionable ledger is a legal terminal state", () => {
  const root = workspace(SANDBOX, "terminal-empty");
  writeProject(root);
  const replayDir = writeReplay(root, { default: contractOnly(), production: EMPTY_CENSUS });
  writeRegistry(root, {
    contractEntries: [contractEntry(CONTRACT, { evidence: ["package.json#exports[./contracts]", "src/contracts/index.ts:3"] })],
    shardLines: { "baseline/01-core.jsonl": [] },
  });

  const run = runEntry({ root, reportPath: join(root, "clean.json"), extraArgs: ["--replay", replayDir, "--knip-version", "6.44.2"] });
  const report = expectReport(run);

  assert.deepEqual(codes(report), [], "an empty, signed ledger with only audited contract findings must pass");
  assert.equal(run.status, 0, "the entry must exit 0 on the terminal state");
  assert.equal(report.summary.actionable, 0, "the terminal state is actionable = 0");
  assert.equal(report.registry.counts.baseline, 0, "the terminal state is an empty baseline");
  assert.equal(report.summary.legal, 1, "the audited contract finding stays legal");
  assert.equal(report.summary.findingsTotal, 1, "the census measured exactly one finding");
});

test("an empty ledger does not absorb an unaudited export", () => {
  const root = workspace(SANDBOX, "terminal-loophole");
  writeProject(root);
  const replayDir = writeReplay(root, { default: contractOnly(), production: EMPTY_CENSUS });
  writeRegistry(root, {
    contractEntries: [contractEntry(CONTRACT, { evidence: ["package.json#exports[./contracts]", "src/contracts/index.ts:3"] })],
    shardLines: { "baseline/01-core.jsonl": [] },
  });

  const withStray = JSON.stringify({
    issues: [
      { file: "src/contracts/preflight.ts", exports: [{ name: "PREFLIGHT_CONTRACT_VERSION", line: 1, col: 14, pos: 10 }] },
      { file: "src/agents/digest.ts", exports: [{ name: "canonicalAgentDigestInput", line: 2, col: 14, pos: 40 }] },
    ],
  });
  const strayReplay = writeReplay(root, { default: withStray, production: EMPTY_CENSUS });
  const run = runEntry({ root, reportPath: join(root, "dirty.json"), extraArgs: ["--replay", strayReplay, "--knip-version", "6.44.2"] });
  const report = expectReport(run);

  assert.equal(run.status, 1, "the empty ledger must not absorb an unaudited export");
  const named = diagnosticsFor(report, "NEW_FINDING");
  assert.equal(named.length, 1);
  assert.equal(named[0]?.identity, "exports:src/agents/digest.ts#canonicalAgentDigestInput");
  assert.equal(report.summary.actionable, 0, "an empty ledger never turns a finding into debt");
});
