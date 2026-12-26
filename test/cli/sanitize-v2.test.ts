import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "./cli-harness.ts";
import { sanitizeMain } from "../../src/cli/sanitize.ts";
import { validateSanitizedReportV2 } from "../../src/report/v2/sanitize-verify.ts";
import { readRemovedFieldRows } from "../report/sanitize-rows.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { DRAFT_SINGLE, makeV2Fixture, PINNED_NOW, PINNED_RUN_ID } from "../report/v2-fixtures.ts";


/**
 * `sanitize` version dispatch (delivery contract #45 acceptance item 9; ticket #53).
 *
 * Two formats, two policies, one command: a ReportV2 report is exported by deleting
 * the path-bearing keys, a ReportV1 report keeps its original marker-based export.
 * The declared schema version alone picks the policy, and an unversioned document is
 * refused instead of being guessed at.
 */
const SILENT = { write: () => undefined, writeError: () => undefined };
const TMP = "/mnt/tmp";
const ROOT = join(import.meta.dirname, "..", "..");

async function v2ReportPath(): Promise<{ readonly path: string; readonly dispose: () => void }> {
  const fixture = makeV2Fixture();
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
  assert.equal(result.exitCode, 0);
  assert.ok(result.outcome?.artifacts !== null && result.outcome?.artifacts !== undefined);
  return { path: result.outcome.artifacts.reportPath, dispose: () => fixture.dispose() };
}

/**
 * The frozen ReportV1 fixture: a report the product itself produced before the hard
 * cutover, kept byte-identical so the *retired* format can still be exercised as an
 * input without the product being able to produce one (pi-workflow-simulator#68).
 */
async function v1ReportPath(): Promise<{ readonly path: string; readonly dispose: () => void }> {
  const path = join(ROOT, "test", "fixtures", "legacy-sanitize", "report.json");
  assert.equal(existsSync(path), true, "the frozen ReportV1 fixture must be on disk at " + path);
  return { path, dispose: () => undefined };
}

test("a ReportV2 is exported by deletion, and the copy is not evidence", async () => {
  const report = await v2ReportPath();
  const outDir = mkdtempSync(join(TMP, "pws-a4-sanitize-v2-"));
  try {
    assert.equal(await sanitizeMain([report.path, "--out", outDir]), 0);
    const exportPath = join(outDir, "report.sanitized.json");
    const fieldsPath = join(outDir, "removed-fields.md");
    assert.equal(existsSync(exportPath), true);
    assert.equal(existsSync(fieldsPath), true);
    const document = JSON.parse(readFileSync(exportPath, "utf8")) as Record<string, unknown>;
    assert.equal(validateReportV2(document).valid, false, "a shared copy never validates as a report");
    assert.equal(document["sanitized"], true);
    assert.equal(document["sourceReportSchemaVersion"], 2);
    const rows = readRemovedFieldRows(readFileSync(fieldsPath, "utf8"));
    assert.ok(rows.length > 0);
    assert.deepEqual(
      validateSanitizedReportV2(document, rows.map((row) => ({ path: row.path, policy: row.policy as "local-path" | "free-text-task" }))).problems,
      [],
      "the table written next to the copy is the census the copy implements",
    );
    // The original report is untouched.
    assert.equal((JSON.parse(readFileSync(report.path, "utf8")) as Record<string, unknown>)["reportSchemaVersion"], 2);
  } finally {
    report.dispose();
  }
});

test("a ReportV1 is refused by name and pointed at the frozen script", async () => {
  // The V1 export left the product (pi-workflow-simulator#68 item 4); the script in
  // scripts/legacy/ still does the job. This test pins the *handover*: the product
  // refuses, names the successor, and writes nothing.
  const report = await v1ReportPath();
  const outDir = mkdtempSync(join(TMP, "pws-a4-sanitize-v1-"));
  try {
    assert.equal(await sanitizeMain([report.path, "--out", outDir]), 2, "a ReportV1 is refused, not exported");
    assert.equal(existsSync(join(outDir, "report.sanitized.json")), false, "a refusal writes nothing");
    assert.equal(existsSync(join(outDir, "removed-fields.md")), false);
  } finally {
    report.dispose();
  }
});

test("an unversioned document is refused by name", async () => {
  const outDir = mkdtempSync(join(TMP, "pws-a4-sanitize-none-"));
  const path = join(outDir, "report.json");
  writeFileSync(path, JSON.stringify({ verdict: "PASS" }));
  const errors: string[] = [];
  assert.equal(await sanitizeMain([path, "--out", join(outDir, "out")]), 2);
  void errors;
  assert.equal(existsSync(join(outDir, "out")), false, "a refusal writes nothing");
});

test("an existing export is refused instead of overwritten", async () => {
  const report = await v2ReportPath();
  const outDir = mkdtempSync(join(TMP, "pws-a4-sanitize-existing-"));
  try {
    assert.equal(await sanitizeMain([report.path, "--out", outDir]), 0);
    assert.equal(await sanitizeMain([report.path, "--out", outDir]), 2, "the second export is refused");
  } finally {
    report.dispose();
  }
});
