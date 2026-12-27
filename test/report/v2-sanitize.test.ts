import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { buildReportV2 } from "../../src/report/v2/build.ts";
import { renderRemovedFieldsV2, validateSanitizedReportV2 } from "../../src/report/v2/sanitize-verify.ts";
import { readRemovedFieldRows } from "./sanitize-rows.ts";
import { sanitizeReportV2 } from "../../src/report/v2/sanitize.ts";
import type { ReportV2 } from "../../src/report/v2/types.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { DRAFT_SINGLE, makeV2Fixture } from "./v2-fixtures.ts";

/**
 * sanitizeV2 (identity #42 section 4): delete the path, keep the summary identity,
 * and make the copy impossible to turn back into the original report.
 *
 * ReportV1's export replaced a path with a marker that still carried the file's
 * basename. That is *reversible enough* to identify the machine, so V2 removes the
 * key outright, and these cases measure that: no path, no basename, no way back.
 */
interface Built {
  readonly report: ReportV2;
  readonly sanitized: ReturnType<typeof sanitizeReportV2>;
  readonly sourceText: string;
}

async function build(): Promise<{ readonly built: Built; readonly dispose: () => void }> {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const input = await fixture.reportInput(DRAFT_SINGLE);
    const report = buildReportV2(input);
    const sourceText = `${JSON.stringify(report, null, 2)}\n`;
    const sourceReportSha256 = createHash("sha256").update(sourceText, "utf8").digest("hex");
    return { built: { report, sanitized: sanitizeReportV2(report, sourceReportSha256), sourceText }, dispose: () => fixture.dispose() };
  } catch (error) {
    fixture.dispose();
    throw error;
  }
}

test("the copy keeps the summary identity and drops every path", async () => {
  const { built, dispose } = await build();
  try {
    const document = built.sanitized.document;
    assert.deepEqual(document.scenario, {
      contractVersion: 2,
      sha256: built.report.scenario.sha256,
      sourceKind: built.report.scenario.sourceKind,
      reference: built.report.scenario.reference,
    });
    assert.equal("path" in document.scenario, false, "the scenario path is deleted, not marked");
    assert.deepEqual(document.target, { sha256: built.report.target.sha256 });
    assert.equal("artifacts" in document, false, "the artifact paths are deleted as a block");
    assert.equal("path" in document.preflight, false);
    assert.equal("cwd" in document.preflight, false);
    for (const agent of document.preflight.agents) assert.equal("path" in agent, false);
    for (const call of document.calls) assert.equal("task" in call.params, false, "params.task is deleted from the copy");
    assert.equal("reportSchemaVersion" in document, false, "a copy is not a report");
    assert.equal(document.sanitized, true);
    assert.equal(document.sanitizedReportVersion, 2);
    assert.equal(document.sourceReportSchemaVersion, 2);
    assert.equal(document.removedFieldCount, built.sanitized.removals.length);
    assert.deepEqual(validateSanitizedReportV2(document, built.sanitized.removals).problems, []);
  } finally {
    dispose();
  }
});

test("no removed path or file name can be recovered from the copy", async () => {
  const { built, dispose } = await build();
  try {
    const text = JSON.stringify(built.sanitized.document);
    const removedValues = [
      built.report.scenario.path,
      built.report.target.path,
      built.report.preflight.cwd,
      built.report.artifacts.reportPath,
      built.report.artifacts.tracePath,
      built.report.artifacts.summaryPath,
      ...built.report.preflight.agents.flatMap((agent) => (agent.path === null ? [] : [agent.path])),
    ];
    for (const value of removedValues) {
      assert.equal(text.includes(value), false, `the copy still carries ${value}`);
    }
    // The stronger claim: the file names the V1 marker used to keep are gone too,
    // and so is the containing tree. (`basename` of the run cwd is "project", a word
    // that also appears as the JSON key `compatibilitySource.project`, so the claim
    // is made on the whole directory instead of on that one ambiguous word.)
    for (const name of ["single.scenario.json", "target.js", "report.json", "trace.jsonl", "summary.md", "/mnt/tmp", "work/project"]) {
      assert.equal(text.includes(name), false, `the copy still carries ${name}`);
    }
    assert.equal(text.includes("[removed:"), false, "V2 deletes the key; it never leaves a marker that names what was deleted");
    assert.equal(basename(removedValues[0] as string), "single.scenario.json", "the basename the V1 export would have kept is one of the names checked above");
    assert.equal(text.includes("do the thing"), false, "the task text is gone too");
  } finally {
    dispose();
  }
});

test("the copy cannot be turned back into the report it came from", async () => {
  const { built, dispose } = await build();
  try {
    const document = built.sanitized.document as unknown as Record<string, unknown>;
    assert.equal(validateReportV2(document).valid, false, "a copy never validates as a report");
    const problems = validateReportV2(document).problems.map((problem) => problem.path);
    assert.ok(problems.includes("reportSchemaVersion"), "the schema version is absent, so the version cannot be claimed back");
    assert.ok(problems.includes("scenario.path"), "the path key is gone and no digest restores it");

    // Even re-adding the deleted *keys* does not resurrect the original: the values
    // are unknown, and the only fingerprint of the original is a one-way digest.
    const reconstructed = {
      ...document,
      reportSchemaVersion: 2,
      scenario: { ...(document["scenario"] as object), path: "/guessed/path.scenario.json" },
      artifacts: built.report.artifacts,
    };
    const attempt = validateReportV2(reconstructed);
    assert.equal(attempt.valid, false, "a guessed path cannot satisfy the deep-equality with the preflight identity");
    assert.ok(
      attempt.problems.some((problem) => problem.message.includes("deep-equal")),
      `expected the identity comparison to refuse the guess, saw ${JSON.stringify(attempt.problems)}`,
    );
  } finally {
    dispose();
  }
});

test("the removal census is exact in both directions", async () => {
  const { built, dispose } = await build();
  try {
    const document = built.sanitized.document;
    assert.deepEqual(
      built.sanitized.removals.map((removal) => removal.path).sort(),
      [
        "scenario.path",
        "preflight.cwd",
        "preflight.scenario.path",
        "preflight.target.path",
        ...built.report.preflight.agents.map((_agent, index) => `preflight.agents[${index}].path`),
        "artifacts",
        ...built.report.calls.filter((call) => "task" in call.params).map((_call, index) => `calls[${index}].params.task`),
        "target.path",
      ].sort(),
      "the policy list is the census of what was deleted",
    );
    // A row without a deletion, or a deletion without a row, is a refusal.
    const withExtraRow = [...built.sanitized.removals, { path: "scenario.title", policy: "local-path" as const }];
    assert.equal(validateSanitizedReportV2(document, withExtraRow).valid, false, "a row the document does not implement is refused");
    const withMissingRow = built.sanitized.removals.filter((removal) => removal.path !== "artifacts");
    assert.equal(validateSanitizedReportV2(document, withMissingRow).valid, false, "a deletion the rows do not record is refused");
  } finally {
    dispose();
  }
});

test("the export documents what it deleted and why it is not evidence", async () => {
  const { built, dispose } = await build();
  try {
    const markdown = renderRemovedFieldsV2({ document: built.sanitized.document, removals: built.sanitized.removals });
    assert.match(markdown, /^# Removed fields/u);
    assert.ok(markdown.includes("not evidence"));
    const rows = readRemovedFieldRows(markdown);
    assert.deepEqual(
      rows.map((row) => row.path),
      built.sanitized.removals.map((removal) => removal.path),
      "the table on disk lists exactly the recorded rows",
    );
  } finally {
    dispose();
  }
});

test("sanitize is stable: a second pass removes nothing more", async () => {
  const { built, dispose } = await build();
  try {
    // SAFETY: the point of the case is to feed the copy back through the policy; the
    // builder only ever asks "does this key exist", which is exactly what it must do
    // for a document whose keys were already deleted.
    const again = sanitizeReportV2(built.sanitized.document as unknown as ReportV2, built.sanitized.document.sourceReportSha256);
    assert.deepEqual(again.removals, [], "a second pass finds nothing left to delete");
    assert.equal(again.document.removedFieldCount, 0, "the count reports what *this* pass deleted");
    const { removedFieldCount: _first, ...firstRest } = built.sanitized.document;
    const { removedFieldCount: _second, ...secondRest } = again.document;
    assert.deepEqual(secondRest, firstRest, "everything but the per-pass counter is a fixed point, so no information accumulates on re-export");
  } finally {
    dispose();
  }
});

test("the source report is never rewritten", async () => {
  const { built, dispose } = await build();
  try {
    assert.equal(built.sourceText.includes("\"reportSchemaVersion\": 2"), true);
    assert.equal(JSON.stringify(built.sanitized.document).includes("reportSchemaVersion"), false);
    // The digest is the only link back, and it is one-way.
    assert.match(built.sanitized.document.sourceReportSha256, /^[0-9a-f]{64}$/u);
    assert.notEqual(built.sanitized.document.sourceReportSha256, built.sourceText);
    assert.equal(built.sourceText.includes("\"sanitized\""), false, "the source report was not mutated into a copy");
  } finally {
    dispose();
  }
});
