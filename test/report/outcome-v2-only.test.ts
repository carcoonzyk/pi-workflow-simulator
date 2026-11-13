import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../cli/cli-harness.ts";
import { simulateTool } from "../extension/extension-harness.ts";
import { usageOutcome, type SimulationOutcome } from "../../src/report/index.ts";
import { DRAFT_SINGLE, PINNED_NOW, PINNED_RUN_ID, makeV2Fixture } from "../report/v2-fixtures.ts";

/**
 * ReportV2 is the *only* identity a new outcome carries (pi-workflow-simulator#68
 * item 3; #44 Resolution section 1 "新模拟只产 ReportV2，删除旧 scenarioPath/targetPath
 * 等重复字段，只保留新身份对象").
 *
 * The claim is not "the fields are undocumented" but "the keys are absent", so every
 * assertion here is a key census over a value the product really produced: the
 * in-process outcome, the Codemode payload and the real \`--json\` stdout. A field kept
 * "for compatibility" as \`null\` would still be a second identity channel - which is
 * exactly what the census refuses.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BIN = join(ROOT, "bin", "pi-workflow-simulator.mjs");
const REMOVED = ["scenarioPath", "targetPath"] as const;
const SILENT = { write: () => undefined, writeError: () => undefined };

function withoutRemoved(value: Record<string, unknown>, where: string): void {
  for (const field of REMOVED) {
    assert.equal(Object.hasOwn(value, field), false, where + ": the outcome must not carry the retired duplicate field " + field);
  }
}

test("no outcome category carries the retired path duplicates, and every one carries the identity slot", () => {
  // The usage outcome is the one the old code built directly, so it is the case that
  // would stay green under a half-done cutover.
  const outcomes: readonly (readonly [string, SimulationOutcome])[] = [["usage", usageOutcome("no scenario given")]];
  for (const [where, outcome] of outcomes) {
    withoutRemoved(outcome as unknown as Record<string, unknown>, where);
    assert.equal(Object.hasOwn(outcome, "scenarioIdentity"), true, where + ": the identity slot is the one surviving channel");
  }
});

test("a real JSON run reports its identity and nothing else", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const result = await runCli({
      argv: ["run", fixture.base.pathOf(DRAFT_SINGLE), "--cwd", fixture.base.cwd],
      env: {},
      homeDir: fixture.base.homeDir,
      runId: PINNED_RUN_ID,
      now: PINNED_NOW,
      packageRoot: fixture.packageRoot,
      io: SILENT,
    });
    const outcome = result.outcome;
    assert.ok(outcome !== null);
    withoutRemoved(outcome as unknown as Record<string, unknown>, "expectation-matched");
    assert.ok(outcome.scenarioIdentity !== null, "a JSON run always has a v2 identity");
    assert.equal(outcome.scenarioIdentity.path, fixture.base.pathOf(DRAFT_SINGLE));
  } finally {
    fixture.dispose();
  }
});

test("the Codemode payload has exactly the declared fields, and none of them is a retired duplicate", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const tool = simulateTool({ env: {}, homeDir: fixture.base.homeDir, packageRoot: fixture.packageRoot });
    const result = await tool.execute(
      "identity-1",
      { scenario: fixture.base.pathOf(DRAFT_SINGLE), context: { cwd: fixture.base.cwd } },
      undefined,
      undefined,
      undefined,
    );
    const payload = result.structuredContent as Record<string, unknown>;
    // The declared field list is the tool's own outputSchema (pi-workflow-simulator#95 removed
    // the second copy): the payload a script receives must match it key for key.
    const output = tool.outputSchema as { readonly required?: readonly string[] };
    assert.deepEqual(Object.keys(payload).sort(), [...(output.required ?? [])].sort(), "the payload's keys are the declared field list");
    assert.deepEqual(Object.keys(payload).sort(), Object.keys((output as { readonly properties?: object }).properties ?? {}).sort(), "and the schema closes over the same set");
    withoutRemoved(payload, "codemode");
    assert.equal(Object.hasOwn(payload, "scenarioIdentity"), true);
  } finally {
    fixture.dispose();
  }
});

test("the real process --json output carries no duplicate path field", () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const result = spawnSync(
      process.execPath,
      [BIN, "run", fixture.base.pathOf(DRAFT_SINGLE), "--cwd", fixture.base.cwd, "--json"],
      { cwd: fixture.root, env: { PATH: dirname(process.execPath), HOME: fixture.base.homeDir }, encoding: "utf8", timeout: 60_000 },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>;
    withoutRemoved(parsed, "cli --json");
    assert.ok(parsed["scenarioIdentity"] !== null, "the CLI's machine output keeps the identity");
  } finally {
    fixture.dispose();
  }
});
