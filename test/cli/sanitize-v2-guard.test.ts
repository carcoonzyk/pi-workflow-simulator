import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, runSanitizeCli } from "./cli-harness.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { DRAFT_SINGLE, makeV2Fixture, PINNED_NOW, PINNED_RUN_ID } from "../report/v2-fixtures.ts";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * The export is a publication path, so the report it publishes must still be a
 * legal ReportV2 (ticket #53, A5 N1: `runSanitizeV2Export` used to take
 * `loaded as ReportV2` and export whatever the file claimed to be).
 *
 * Two kinds of statement live here and neither is a helper test:
 *
 * - the *behaviour* of `sanitize` on a report that really exists on disk: a legal
 *   one exports (path deleted, digest identity kept), a tampered one exits 2 with
 *   the named refusal and publishes nothing;
 * - the refusal is attributed to the v2 branch only: a broken ReportV1 keeps its
 *   original V1 refusal instead of being reported as an invalid ReportV2.
 */
const SILENT = { write: () => undefined, writeError: () => undefined };
const TMP = "/mnt/tmp";

/**
 * The stable refusal name a forged ReportV2 gets, spelled out here rather than imported
 * from `src/cli/sanitize/v2.ts` (pi-workflow-simulator#95: the constant is the module's
 * own, not a second published surface). Pinning the literal is the stronger assertion:
 * the contract is the string a publication path emits, so a renamed constant that kept
 * the message would still fail here.
 */
const SANITIZE_INVALID_REPORT_V2_CODE = "invalid-report-v2";

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** One real PASS run through the CLI, so the report under test is production output. */
async function passReport(): Promise<{ readonly path: string; readonly text: string; readonly dispose: () => void }> {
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
  const artifacts = result.outcome?.artifacts;
  assert.ok(artifacts !== null && artifacts !== undefined);
  return { path: artifacts.reportPath, text: readFileSync(artifacts.reportPath, "utf8"), dispose: () => fixture.dispose() };
}

/** A copy of a real report with one field rewritten, exactly as a forger would leave it. */
function tamperedReport(source: string, mutate: (report: Record<string, unknown>) => void): string {
  const report = JSON.parse(readFileSync(source, "utf8")) as Record<string, unknown>;
  mutate(report);
  const dir = mkdtempSync(join(TMP, "pws-a4b-tampered-"));
  const path = join(dir, "report.json");
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  return path;
}

async function sanitize(reportPath: string): Promise<{ readonly exitCode: number; readonly message: string; readonly outDir: string; readonly sourceText: string }> {
  const outDir = join(mkdtempSync(join(TMP, "pws-a4b-out-")), "export");
  const sourceText = readFileSync(reportPath, "utf8");
  const result = await runSanitizeCli({ argv: [reportPath, "--out", outDir], io: SILENT });
  return { exitCode: result.exitCode, message: result.message, outDir, sourceText };
}

/**
 * The refusal contract: exit 2, the named code first, the offending field named
 * next, and not one byte published. `sourceText` lets the caller prove the input
 * was not rewritten on the way out.
 */
function assertNamedRefusal(input: { readonly exitCode: number; readonly message: string; readonly outDir: string; readonly sourceText: string }, reportPath: string, field: string): void {
  assert.equal(input.exitCode, 2, `a tampered report is a refusal before writing, got "${input.message}"`);
  assert.ok(input.message.startsWith(`${SANITIZE_INVALID_REPORT_V2_CODE}: `), `the refusal must carry its stable name ${SANITIZE_INVALID_REPORT_V2_CODE}, got "${input.message}"`);
  assert.ok(input.message.includes(field), `the refusal must name the offending field ${field}, got "${input.message}"`);
  assert.equal(existsSync(input.outDir), false, "a refusal writes nothing: no export directory may appear");
  assert.equal(readFileSync(reportPath, "utf8"), input.sourceText, "sanitize never rewrites the report it refuses");
}

test("the v2 guard: a legal ReportV2 still exports with its path deleted and its digest identity kept", async () => {
  const report = await passReport();
  try {
    const original = JSON.parse(report.text) as Record<string, unknown>;
    const result = await sanitize(report.path);
    assert.equal(result.exitCode, 0, `the guard must not refuse a legal report: ${result.message}`);
    const document = JSON.parse(readFileSync(join(result.outDir, "report.sanitized.json"), "utf8")) as Record<string, unknown>;
    const scenario = document["scenario"] as Record<string, unknown>;
    const identity = original["scenario"] as Record<string, unknown>;
    assert.equal(Object.hasOwn(scenario, "path"), false, "the local path is deleted, not marked");
    assert.deepEqual(
      scenario,
      { contractVersion: identity["contractVersion"], sha256: identity["sha256"], sourceKind: identity["sourceKind"], reference: identity["reference"] },
      "the digest identity survives the export unchanged",
    );
    assert.equal(document["sourceReportSha256"], sha256(report.text), "the export is anchored to the exact source bytes");
    assert.equal(document["verdict"], original["verdict"], "the verdict is carried, not re-judged");
    assert.equal(validateReportV2(document).valid, false, "a shared copy never becomes a ReportV2");
  } finally {
    report.dispose();
  }
});

test("the v2 guard: a tampered verdict is refused by name and publishes nothing", async () => {
  const report = await passReport();
  try {
    const path = tamperedReport(report.path, (value) => {
      value["verdict"] = "VIOLATION";
    });
    // The forgery this ticket was opened for: every check still says passed.
    const forged = JSON.parse(readFileSync(path, "utf8")) as { checks: readonly { status: string }[]; verdict: string };
    assert.equal(forged.verdict, "VIOLATION");
    assert.ok(forged.checks.every((check) => check.status === "passed"));
    assertNamedRefusal(await sanitize(path), path, "verdict");
  } finally {
    report.dispose();
  }
});

test("the v2 guard: a tampered scenario digest is refused by name, not silently exported", async () => {
  const report = await passReport();
  try {
    const path = tamperedReport(report.path, (value) => {
      const scenario = value["scenario"] as Record<string, unknown>;
      scenario["sha256"] = "0".repeat(64);
    });
    const refused = await sanitize(path);
    assertNamedRefusal(refused, path, "deep-equal");
    assert.ok(refused.message.includes("scenario"), `the refusal must name the identity block, got "${refused.message}"`);
  } finally {
    report.dispose();
  }
});

test("the v2 guard: checks that disagree with the verdict are refused by name", async () => {
  const report = await passReport();
  try {
    const path = tamperedReport(report.path, (value) => {
      const checks = value["checks"] as { status: string }[];
      const first = checks[0];
      if (first === undefined) throw new Error("the fixture report must carry at least one check");
      first.status = "failed";
    });
    assertNamedRefusal(await sanitize(path), path, "PASS requires every check to pass");
  } finally {
    report.dispose();
  }
});

test("the v2 guard: a ReportV1 is refused by its own name and pointed at the frozen script", async () => {
  // The V1 export left the product entirely (pi-workflow-simulator#68 item 4). What
  // this test still has to prove is the *attribution* half the v2 guard exists for:
  // a ReportV1 is never diagnosed as a broken ReportV2, and the caller is told where
  // the export went. The input is the frozen ReportV1 fixture - a report the product
  // itself produced before the cutover - plus a tampered copy, so the refusal cannot
  // be an artefact of one particular document.
  const frozen = join(ROOT, "test", "fixtures", "legacy-sanitize", "report.json");
  const tampered = tamperedReport(frozen, (value) => {
    value["verdict"] = "VIOLATION";
  });
  for (const path of [frozen, tampered]) {
    const refused = await sanitize(path);
    assert.equal(refused.exitCode, 2, `a ReportV1 is refused, got "${refused.message}"`);
    assert.equal(refused.message.startsWith(SANITIZE_INVALID_REPORT_V2_CODE), false, `the v2 guard must not claim a ReportV1: "${refused.message}"`);
    assert.ok(refused.message.includes("scripts/legacy/sanitize-report-v1.mjs"), `the refusal names the tool that still can: "${refused.message}"`);
    assert.equal(existsSync(refused.outDir), false, "a refusal writes nothing: no export directory may appear");
    assert.equal(readFileSync(path, "utf8"), refused.sourceText, "sanitize never rewrites the report it refuses");
  }
});
