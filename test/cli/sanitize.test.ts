import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../../src/cli/index.ts";
import { buildReportV1, renderSummary, reportLayout } from "../../src/report/index.ts";
import { validateReportV1 } from "../../src/contracts/report.ts";
import {
  REMOVED_FIELDS_FILE,
  SANITIZED_REPORT_FILE,
  buildSanitizedReport,
  renderRemovedFields,
  runSanitizeCli,
  validateSanitizedReportV1,
} from "../../src/cli/sanitize.ts";
import { TARGET_DIGEST, artifactsUnder, callProjection, checkRecord, rawCall, reportInput } from "../report/fixtures.ts";
import { FAILED_CHECK } from "../contracts/fixtures.ts";
import { TASK_SENTINEL } from "./fixtures/index.ts";

/**
 * `sanitize` end to end (lane C2, pi-workflow-simulator#25 item 2; design #7
 * section 5: "共享报告须显式生成 sanitize 版本并列出删减字段，脱敏版不冒充原始证据").
 *
 * Every case here is a statement about a *file* or about the difference between two
 * files, not about a helper: the removal table is compared with the markers that
 * really landed in the document, and the export is handed to the *original*
 * `validateReportV1` to prove a shared copy cannot become evidence by accident.
 */
const TMP_BASE = "/mnt/tmp";
const ARTIFACTS_DIR = "/mnt/tmp/pws-c2-sanitize/artifacts/runs/demo-scenario/" + TARGET_DIGEST + "/run-1";

/** A report that populates every field the policy can redact, plus the B2 task sentinel. */
function maximalReport() {
  return buildReportV1(
    reportInput({
      scenario: { path: "/mnt/tmp/pws-c2-sanitize/scenarios/demo-scenario.ts", contractVersion: 1 },
      target: { path: "/mnt/tmp/pws-c2-sanitize/targets/demo-target.js", sha256: TARGET_DIGEST },
      artifacts: artifactsUnder(ARTIFACTS_DIR),
      calls: [
        callProjection({ params: { agent: "worker", task: `${TASK_SENTINEL}: implement the ticket` } }),
        callProjection({
          callId: "call-2",
          key: "104-r1",
          openedAt: 3,
          settledAt: 4,
          params: { agent: "reviewer", task: `${TASK_SENTINEL}: review the delivery` },
          result: { ok: true, output: "VERDICT: PASS" },
        }),
      ],
      rawCalls: [rawCall(), rawCall({ callId: "raw-2", key: "104-r1", launchCallId: "call-2" })],
      checks: [
        checkRecord("public-result", "passed"),
        checkRecord(FAILED_CHECK, "failed", "reviewer task does not carry the worker output"),
      ],
      execution: { outcome: "completed", failureKind: null, partial: true },
      verdict: "VIOLATION",
      expectation: { matched: true, expectedVerdict: "VIOLATION", failedChecks: [FAILED_CHECK] },
    }),
  );
}

const SHA = "c".repeat(64);

function build(): ReturnType<typeof buildSanitizedReport> {
  return buildSanitizedReport({ report: maximalReport(), sourceReportSha256: SHA });
}

/** Every string leaf, so "no local path survived" can be scanned instead of sampled. */
function stringLeaves(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) stringLeaves(item, out);
    return out;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) stringLeaves(item, out);
  }
  return out;
}

/** The marker census, derived from the document and not from the builder's own list. */
function markers(document: unknown): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (value: unknown, path: string): void => {
    if (typeof value === "string") {
      const match = /^\[removed: ([a-z-]+)(?:,[^\]]*)?\]$/u.exec(value);
      if (match !== null && match[1] !== undefined) found.set(path, match[1]);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        walk(item, `${path}[${index}]`);
      });
      return;
    }
    if (typeof value === "object" && value !== null) {
      for (const [key, item] of Object.entries(value)) walk(item, path === "" ? key : `${path}.${key}`);
    }
  };
  walk(document, "");
  return found;
}

test("the export drops the named inventory and records every removal", () => {
  const { document, removals } = build();
  assert.deepEqual(
    removals.map((removal) => `${removal.path} ${removal.policy}`),
    [
      "scenario.path local-path-basename",
      "target.path local-path-basename",
      "preflight.cwd local-path",
      "preflight.agents[0].path local-path",
      "preflight.scenario.path local-path-basename",
      "preflight.target.path local-path-basename",
      "calls[0].params.task free-text-task",
      "calls[1].params.task free-text-task",
      "artifacts.reportPath local-path",
      "artifacts.tracePath local-path",
      "artifacts.summaryPath local-path",
    ],
  );
  assert.equal(document.removedFieldCount, removals.length, "the recorded count is the census, not a guess");
  // The basename survives so a reader still knows what was simulated.
  assert.match(document.scenario.path, /was demo-scenario\.ts/u);
  assert.match(document.target.path, /was demo-target\.js/u);
  assert.equal(document.sourceReportSha256, SHA);
  assert.equal(document.sanitized, true);
});

test("the export cannot pass the original ReportV1 identity check", () => {
  const { document } = build();
  const original = validateReportV1(document);
  assert.equal(original.valid, false, "a shared copy must not validate as a report");
  assert.ok(
    original.problems.some((problem) => problem.path === "reportSchemaVersion"),
    `the identity refusal must name reportSchemaVersion, saw ${JSON.stringify(original.problems)}`,
  );
  assert.deepEqual(validateSanitizedReportV1(document, build().removals).problems, []);
  // Restoring the identity field is refused too: "sanitized" is not a cosmetic label.
  const relabelled = validateSanitizedReportV1({ ...document, reportSchemaVersion: 1 }, build().removals);
  assert.equal(relabelled.valid, false);
  assert.ok(relabelled.problems.some((problem) => problem.path === "reportSchemaVersion"));
});

test("no local absolute path or task text survives, and the evidence that must survive does", () => {
  const report = maximalReport();
  const { document } = build();
  assert.deepEqual(
    stringLeaves(document).filter((value) => value.startsWith("/")),
    [],
    "the export must not carry a local absolute path",
  );
  const serialised = JSON.stringify(document);
  assert.equal(serialised.includes(TASK_SENTINEL), false, "the task text must not survive the export");
  assert.equal(JSON.stringify(report.calls).includes(TASK_SENTINEL), true, "the control is real: the report carries it");
  // Not "delete everything": the judgement, the identity digest and the check evidence stay.
  assert.equal(document.verdict, report.verdict);
  assert.deepEqual(document.expectation, report.expectation);
  assert.deepEqual(document.checks, report.checks);
  assert.equal(document.target.sha256, report.target.sha256);
  assert.deepEqual(document.execution, report.execution);
  assert.deepEqual(document.runtime, report.runtime);
  assert.deepEqual([...document.calls.map((call) => call.result)], [...report.calls.map((call) => call.result)]);
  assert.equal(document.calls[0]?.params["agent"], "worker", "non free-text params stay as evidence");
});

test("the removal table and the document agree in both directions", () => {
  const { document, removals } = build();
  const found = markers(document);
  assert.deepEqual([...found.keys()].sort(), removals.map((removal) => removal.path).sort());
  for (const removal of removals) assert.equal(found.get(removal.path), removal.policy, removal.path);

  // A marker the list does not explain, and a row the document does not carry, are both refused.
  const unlisted = validateSanitizedReportV1(
    { ...document, checks: [...document.checks, { name: "extra", status: "passed", message: "[removed: local-path]" }] },
    removals,
  );
  assert.equal(unlisted.valid, false);
  assert.ok(unlisted.problems.some((problem) => problem.message.includes("does not record")));
  const dropped = validateSanitizedReportV1(document, removals.slice(1));
  assert.equal(dropped.valid, false);

  const table = renderRemovedFields({ document, removals });
  assert.match(table, /^# Removed fields/u);
  for (const removal of removals) {
    // The cell pair, not the bare path: `scenario.path` is a substring of
    // `preflight.scenario.path`, and a loose count would pass on the wrong row.
    const row = `| \`${removal.path}\` | \`${removal.policy}\` |`;
    assert.equal(table.split(row).length - 1, 1, `${removal.path} must be listed exactly once`);
  }
  assert.equal(table.includes(TASK_SENTINEL), false, "the table records the length, never the text");
});

test("the summary never copied the task text, and the export does not either", () => {
  const report = maximalReport();
  const layout = reportLayout({
    root: "/mnt/tmp/pws-c2-sanitize/artifacts/runs",
    scenarioPath: report.scenario.path,
    targetDigest: TARGET_DIGEST,
    runId: "run-1",
  });
  const summary = renderSummary({ layout, report, faults: [] });
  // The B2 negative control, unchanged: the report carries the sentinel, the summary does not.
  assert.equal(JSON.stringify(report.calls).includes(TASK_SENTINEL), true);
  assert.equal(summary.includes(TASK_SENTINEL), false);
  assert.equal(JSON.stringify(build().document).includes(TASK_SENTINEL), false);
});

interface Case {
  readonly root: string;
  readonly reportPath: string;
  readonly outDir: string;
  readonly originalText: string;
  dispose(): void;
}

function makeCase(): Case {
  const root = mkdtempSync(join(TMP_BASE, "pws-c2-sanitize-"));
  const reportPath = join(root, "report.json");
  const originalText = `${JSON.stringify(maximalReport(), null, 2)}\n`;
  writeFileSync(reportPath, originalText);
  return { root, reportPath, outDir: join(root, "shared"), originalText, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

async function runSanitize(argv: readonly string[]): Promise<{ result: Awaited<ReturnType<typeof runSanitizeCli>>; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const result = await runSanitizeCli({
    argv,
    io: { write: (text) => out.push(text), writeError: (text) => err.push(text) },
  });
  return { result, out: out.join(""), err: err.join("") };
}

test("the subcommand writes the two-file export and never rewrites the original report", async () => {
  const fixture = makeCase();
  try {
    const { result, out, err } = await runSanitize([fixture.reportPath, "--out", fixture.outDir]);
    assert.equal(result.exitCode, 0, err);
    assert.equal(err, "");
    assert.equal(result.removedFieldCount, 11);
    assert.deepEqual(readdirSync(fixture.outDir).sort(), [REMOVED_FIELDS_FILE, SANITIZED_REPORT_FILE].sort());
    assert.equal(readFileSync(fixture.reportPath, "utf8"), fixture.originalText, "the original evidence is read-only here");
    assert.ok(statSync(join(fixture.outDir, SANITIZED_REPORT_FILE)).size > 0);

    const document = JSON.parse(readFileSync(join(fixture.outDir, SANITIZED_REPORT_FILE), "utf8"));
    assert.equal(document.sanitized, true);
    assert.equal(validateReportV1(document).valid, false);
    const table = readFileSync(join(fixture.outDir, REMOVED_FIELDS_FILE), "utf8");
    assert.equal(table.includes(TASK_SENTINEL), false);
    assert.match(out, /report\.sanitized\.json/u);
    assert.match(out, /11 fields removed/u);
  } finally {
    fixture.dispose();
  }
});

test("a sanitized export is refused as input, so a copy can never become the evidence", async () => {
  const fixture = makeCase();
  try {
    assert.equal((await runSanitize([fixture.reportPath, "--out", fixture.outDir])).result.exitCode, 0);
    const again = await runSanitize([join(fixture.outDir, SANITIZED_REPORT_FILE), "--out", join(fixture.root, "again")]);
    assert.equal(again.result.exitCode, 2);
    assert.match(again.err, /is not a ReportV1/u);
    assert.match(again.err, /reportSchemaVersion/u);
    assert.deepEqual(readdirExists(join(fixture.root, "again")), false);
  } finally {
    fixture.dispose();
  }
});

test("refusals exit 2 and write nothing", async () => {
  const fixture = makeCase();
  const notAReport = join(fixture.root, "not-a-report.json");
  writeFileSync(notAReport, '{"verdict":"PASS"}\n');
  try {
    const cases: readonly { readonly argv: readonly string[]; readonly outDir: string; readonly reason: RegExp }[] = [
      { argv: [], outDir: join(fixture.root, "none-1"), reason: /missing report path/u },
      {
        argv: ["report.json", "--out", join(fixture.root, "none-2")],
        outDir: join(fixture.root, "none-2"),
        reason: /absolute report path/u,
      },
      {
        argv: [fixture.reportPath, "--out", "shared"],
        outDir: join(fixture.root, "shared"),
        reason: /absolute output directory/u,
      },
      { argv: [fixture.reportPath], outDir: join(fixture.root, "none-4"), reason: /--out/u },
      { argv: [notAReport, "--out", join(fixture.root, "none-5")], outDir: join(fixture.root, "none-5"), reason: /is not a ReportV1/u },
      { argv: [join(fixture.root, "missing.json"), "--out", join(fixture.root, "none-6")], outDir: join(fixture.root, "none-6"), reason: /could not be read/u },
    ];
    for (const item of cases) {
      const { result, err } = await runSanitize(item.argv);
      assert.equal(result.exitCode, 2, item.argv.join(" "));
      assert.match(err, item.reason, item.argv.join(" "));
      assert.equal(readdirExists(item.outDir), false, `${item.argv.join(" ")} must not create an output directory`);
    }
  } finally {
    fixture.dispose();
  }
});

test("the bin entry routes sanitize before it can be mistaken for a run command", async () => {
  const fixture = makeCase();
  try {
    // `run sanitize` would be an unknown command (exit 2); exit 0 proves the
    // dispatcher reached the export and that the binary really exposes it.
    assert.equal(await main(["sanitize", fixture.reportPath, "--out", fixture.outDir]), 0);
    assert.deepEqual(readdirSync(fixture.outDir).sort(), [REMOVED_FIELDS_FILE, SANITIZED_REPORT_FILE].sort());
  } finally {
    fixture.dispose();
  }
});

test("an existing export is refused instead of overwritten", async () => {
  const fixture = makeCase();
  try {
    assert.equal((await runSanitize([fixture.reportPath, "--out", fixture.outDir])).result.exitCode, 0);
    const before = readFileSync(join(fixture.outDir, REMOVED_FIELDS_FILE), "utf8");
    const second = await runSanitize([fixture.reportPath, "--out", fixture.outDir]);
    assert.equal(second.result.exitCode, 2);
    assert.match(second.err, /refusing to overwrite/u);
    assert.equal(readFileSync(join(fixture.outDir, REMOVED_FIELDS_FILE), "utf8"), before);
  } finally {
    fixture.dispose();
  }
});

function readdirExists(path: string): boolean {
  try {
    readdirSync(path);
    return true;
  } catch {
    return false;
  }
}
