import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { buildReportV2 } from "../../src/report/v2/build.ts";
import { reportLayoutV2, type ReportLayoutV2 } from "../../src/report/v2/layout.ts";
import { renderSummaryV2 } from "../../src/report/v2/summary.ts";
import type { ReportInputV2, ReportV2 } from "../../src/report/v2/types.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { writeReportV2Artifacts, type WriteReportInputV2 } from "../../src/report/v2/write.ts";
import { DRAFT_SINGLE, makeV2Fixture, type V2Fixture } from "./v2-fixtures.ts";

/**
 * Write + read-back of the three V2 artifacts (identity #42 section 4).
 *
 * The reader half is the part that matters: a file is not evidence until it has
 * been parsed again and its identity compared with the one that was in memory.
 *
 * Since pi-workflow-simulator#95 the read-back is **not exported**: it has no caller
 * outside `writeReportV2Artifacts`, and an export kept alive only for the suite is
 * the debt this wave closes. Every refusal below is therefore reached through the
 * public write entry - which is exactly where a caller can observe it (exit 4
 * `report-failed`) - and the two branches a caller *cannot* make inconsistent are
 * covered where their facts are observable instead (the public validator, and a
 * layout that makes the writer's own bookkeeping disagree with the bytes on disk).
 */
interface Written {
  readonly fixture: V2Fixture;
  readonly reportInput: ReportInputV2;
  readonly input: WriteReportInputV2;
}

/**
 * The refusal a caller can actually observe (#95 fix round 1). The class is
 * module-internal, so the pin is the `name` it publishes plus the stage and
 * problems it carries — the same three facts the old `instanceof` covered.
 */
function writeRefusalOf(error: unknown): { readonly stage: string; readonly problems: readonly string[] } {
  assert.ok(error instanceof Error, `expected a ReportWriteErrorV2, saw ${String(error)}`);
  assert.equal(error.name, "ReportWriteErrorV2", `expected a ReportWriteErrorV2, saw ${String(error)}`);
  return error as Error & { readonly stage: string; readonly problems: readonly string[] };
}

/** Asserts the write entry refused, and that the named problem mentions `expected`. */
function refusesNaming(expected: RegExp): (error: unknown) => boolean {
  return (error: unknown) => {
    const refusal = writeRefusalOf(error);
    assert.equal(refusal.stage, "readback", `expected a read-back refusal, saw stage ${refusal.stage}`);
    assert.ok(
      refusal.problems.some((problem) => expected.test(problem)),
      `expected a problem matching ${String(expected)}, saw ${JSON.stringify(refusal.problems)}`,
    );
    return true;
  };
}

async function writeReal(): Promise<Written> {
  const fixture = makeV2Fixture();
  fixture.base.write(DRAFT_SINGLE, fixture.base.single());
  const ran = await fixture.runReal(DRAFT_SINGLE);
  const reportInput = fixture.inputFrom(ran);
  const report = buildReportV2(reportInput);
  const summary = renderSummaryV2({ layout: reportInput.layout, report, faults: ran.run.faults });
  const written: WriteReportInputV2 = { layout: reportInput.layout, report, events: ran.run.kernel?.trace ?? [], summary };
  writeReportV2Artifacts(written);
  return { fixture, reportInput, input: written };
}

async function withWritten(run: (value: Written) => void): Promise<void> {
  const written = await writeReal();
  try {
    run(written);
  } finally {
    written.fixture.dispose();
  }
}

/** A second, empty run directory for the same run: the writer refuses the first one twice. */
function relayout(input: ReportInputV2, runId: string): ReportLayoutV2 {
  return reportLayoutV2({
    root: input.layout.root,
    identity: input.identity,
    targetDigest: input.target.sha256,
    runId,
  });
}

/** Rebuilds the report for another layout directory, keeping every other input. */
function reinput(input: ReportInputV2, layout: ReportLayoutV2): ReportInputV2 {
  return { ...input, layout };
}

test("three artifacts land in the identity directory and read back", () => {
  return withWritten(({ input }) => {
    for (const path of [input.layout.reportPath, input.layout.tracePath, input.layout.summaryPath]) {
      assert.equal(existsSync(path), true, `${path} must exist`);
    }
    const report = JSON.parse(readFileSync(input.layout.reportPath, "utf8")) as Record<string, unknown>;
    assert.equal(report["reportSchemaVersion"], 2);
    assert.deepEqual(report["scenario"], input.report.scenario);
    assert.deepEqual(report["preflight"], input.report.preflight);
  });
});

test("the write entry refuses what it cannot read back as the run it just made", () => {
  return withWritten(({ reportInput, input }) => {
    const layout = relayout(reportInput, "20260101T000000000Z-feedface");
    const rebuilt = buildReportV2(reinput(reportInput, layout));
    const summary = renderSummaryV2({ layout, report: rebuilt, faults: [] });
    const events = input.events;

    // A report the validator refuses: the read-back runs the full contract again.
    const wrongVersion = { ...rebuilt, reportSchemaVersion: 1 } as unknown as ReportV2;
    assert.throws(
      () => writeReportV2Artifacts({ layout, report: wrongVersion, events, summary }),
      refusesNaming(/reportSchemaVersion/u),
    );

    // The report names artifacts somewhere else than where this run wrote them.
    const elsewhere = { ...rebuilt, artifacts: { ...rebuilt.artifacts, reportPath: "/mnt/tmp/elsewhere/report.json" } };
    assert.throws(
      () => writeReportV2Artifacts({ layout: relayout(reportInput, "20260101T000000000Z-feedfac1"), report: elsewhere, events, summary }),
      refusesNaming(/records .*elsewhere\/report\.json, but this run wrote/u),
    );

    // A summary that lost its heading, and a summary that stopped quoting the identity.
    for (const [name, bad] of [
      ["heading", "not a summary\n"],
      ["facts", summary.replace(rebuilt.scenario.reference, "<redacted>")],
    ] as const) {
      const runId = name === "heading" ? "20260101T000000000Z-feedfac2" : "20260101T000000000Z-feedfac3";
      const dir = relayout(reportInput, runId);
      assert.throws(
        () => writeReportV2Artifacts({ layout: dir, report: buildReportV2(reinput(reportInput, dir)), events, summary: bad }),
        refusesNaming(/summary\.md/u),
        `a summary without its ${name} must be refused`,
      );
    }
  });
});

test("the read-back reads the file it wrote, not the events it remembers", () => {
  return withWritten(({ reportInput, input }) => {
    // The writer is the only composer of the three paths, so this layout cannot come
    // out of `reportLayoutV2`; it is the shortest way to make the file the read-back
    // opens differ from the file the writer meant. A read-back that trusted its own
    // in-memory trace would accept it.
    const same = relayout(reportInput, "20260101T000000000Z-tracealias");
    const aliased: ReportLayoutV2 = { ...same, tracePath: same.reportPath };
    const report = buildReportV2(reinput(reportInput, aliased));
    assert.throws(
      () => writeReportV2Artifacts({ layout: aliased, report, events: input.events, summary: renderSummaryV2({ layout: aliased, report, faults: [] }) }),
      refusesNaming(/trace\.jsonl/u),
    );
  });
});

test("the anchor is the identity in memory, never a re-read of the scenario file", () => {
  return withWritten(({ reportInput, input }) => {
    const layout = relayout(reportInput, "20260101T000000000Z-drift01");
    // (1) The scenario file changes on disk *after* the run. The evidence of the run
    // that happened must not move: a read-back that re-hashed the file would now
    // reject its own report.
    writeFileSync(reportInput.identity.path, `${JSON.stringify({ contractVersion: 2 }, null, 2)}\n`);
    const report = buildReportV2(reinput(reportInput, layout));
    const summary = renderSummaryV2({ layout, report, faults: [] });
    assert.doesNotThrow(() => writeReportV2Artifacts({ layout, report, events: input.events, summary }));

    // (2) The in-memory report answers with a different identity than the bytes it
    // wrote. That is the only shape in which memory and disk can disagree through the
    // public entry, and it is the property itself: the anchor is the value the run
    // held, not a value the read-back re-derives.
    const driftingLayout = relayout(reportInput, "20260101T000000000Z-drift02");
    const settled = buildReportV2(reinput(reportInput, driftingLayout));
    let reads = 0;
    const drifting = {
      ...settled,
      get scenario() {
        reads += 1;
        return reads === 1 ? settled.scenario : { ...settled.scenario, sha256: "9".repeat(64) };
      },
    } as ReportV2;
    assert.throws(
      () =>
        writeReportV2Artifacts({
          layout: driftingLayout,
          report: drifting,
          events: input.events,
          summary: renderSummaryV2({ layout: driftingLayout, report: settled, faults: [] }),
        }),
      refusesNaming(/the recorded scenario identity is not the one this run read/u),
    );
  });
});

test("corrupted bytes on disk are still refused by the public validator", () => {
  return withWritten(({ input }) => {
    // The two read-back branches a caller cannot reach (unparseable bytes, a report
    // that no longer validates) are the ones a filesystem fault produces. Their facts
    // stay covered on the public read path every consumer uses: the bytes are read
    // back and handed to `validateReportV2`.
    const bytes = readFileSync(input.layout.reportPath, "utf8");
    writeFileSync(input.layout.reportPath, `${bytes.slice(0, bytes.length / 2)}\n`);
    assert.throws(() => JSON.parse(readFileSync(input.layout.reportPath, "utf8")), /JSON/u, "a truncated report is not parseable");

    const report = JSON.parse(bytes) as Record<string, unknown>;
    writeFileSync(input.layout.reportPath, `${JSON.stringify({ ...report, reportSchemaVersion: 1 }, null, 2)}\n`);
    const reread = JSON.parse(readFileSync(input.layout.reportPath, "utf8")) as unknown;
    assert.equal(validateReportV2(reread).valid, false, "a rewritten schema version is refused by the public validator");
    writeFileSync(input.layout.reportPath, bytes);
    assert.equal(validateReportV2(JSON.parse(bytes) as unknown).valid, true, "the untouched bytes still validate");
  });
});

test("the on-disk artifacts path is re-derivable from the report's own identity", () => {
  return withWritten(({ input }) => {
    // The evidence must live exactly where its own identity puts it. Deriving the
    // layout *from the written report* (never from the writer's bookkeeping) is the
    // independent half of "artifacts paths agree with the identity layout".
    const report = JSON.parse(readFileSync(input.layout.reportPath, "utf8")) as ReportV2;
    const runId = input.layout.reportPath.split("/").at(-2) ?? "";
    const derived = reportLayoutV2({ root: input.layout.root, identity: report.scenario, targetDigest: report.target.sha256, runId });
    assert.deepEqual(
      [derived.reportPath, derived.tracePath, derived.summaryPath],
      [report.artifacts.reportPath, report.artifacts.tracePath, report.artifacts.summaryPath],
      "the identity derives the three paths the evidence is actually at",
    );
  });
});

test("an existing artifact is refused instead of overwritten", () => {
  return (async () => {
    const written = await writeReal();
    try {
      assert.throws(() => writeReportV2Artifacts(written.input), /refusing to overwrite/u);
    } finally {
      written.fixture.dispose();
    }
  })();
});

test("a refused write reports the stage it failed at", () => {
  return withWritten(({ input }) => {
    assert.throws(
      () => writeReportV2Artifacts({ ...input, layout: { ...input.layout, dir: "/proc/forbidden/a4", reportPath: "/proc/forbidden/a4/report.json" } }),
      (error: unknown) => {
        const refusal = writeRefusalOf(error);
        assert.ok(["check", "mkdir", "write"].includes(refusal.stage), `unexpected stage ${refusal.stage}`);
        return true;
      },
    );
  });
});
