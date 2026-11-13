import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { buildReportV2 } from "../../src/report/v2/build.ts";
import { reportLayoutV2 } from "../../src/report/v2/layout.ts";
import type { ReportV2 } from "../../src/report/v2/types.ts";
import { renderSummaryV2 } from "../../src/report/v2/summary.ts";
import { verifyReportV2Artifacts, writeReportV2Artifacts, type WriteReportInputV2 } from "../../src/report/v2/write.ts";
import { DRAFT_SINGLE, makeV2Fixture, type V2Fixture } from "./v2-fixtures.ts";

/**
 * Write + read-back of the three V2 artifacts (identity #42 section 4).
 *
 * The reader half is the part that matters: a file is not evidence until it has
 * been parsed again and its identity compared with the one that was in memory. Each
 * tamper case below corrupts exactly one fact on disk and requires the read-back to
 * refuse, naming the field.
 */
interface Written {
  readonly fixture: V2Fixture;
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

function namedWriteRefusal(error: unknown): boolean {
  writeRefusalOf(error);
  return true;
}

async function writeReal(): Promise<Written> {
  const fixture = makeV2Fixture();
  fixture.base.write(DRAFT_SINGLE, fixture.base.single());
  const ran = await fixture.runReal(DRAFT_SINGLE);
  const input = fixture.inputFrom(ran);
  const report = buildReportV2(input);
  const summary = renderSummaryV2({ layout: input.layout, report, faults: ran.run.faults });
  const written: WriteReportInputV2 = { layout: input.layout, report, events: ran.run.kernel?.trace ?? [], summary };
  writeReportV2Artifacts(written);
  return { fixture, input: written };
}

async function withWritten(run: (value: Written) => void): Promise<void> {
  const written = await writeReal();
  try {
    run(written);
  } finally {
    written.fixture.dispose();
  }
}

/** Rewrites one artifact with a mutated parse of itself; nothing else changes. */
function mutate(path: string, patch: (value: Record<string, unknown>) => Record<string, unknown>): void {
  const value = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  writeFileSync(path, `${JSON.stringify(patch(value), null, 2)}\n`);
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

test("the read-back refuses a report whose identity facts were rewritten", () => {
  return (async () => {
    const cases: readonly { readonly name: string; readonly patch: (value: Record<string, unknown>) => Record<string, unknown> }[] = [
      {
        name: "scenario sha",
        patch: (value) => ({ ...value, scenario: { ...(value["scenario"] as object), sha256: "0".repeat(64) } }),
      },
      {
        name: "scenario sourceKind",
        patch: (value) => ({ ...value, scenario: { ...(value["scenario"] as object), sourceKind: "catalog" } }),
      },
      {
        name: "scenario reference",
        patch: (value) => ({ ...value, scenario: { ...(value["scenario"] as object), reference: "x/y" } }),
      },
      {
        name: "preflight copy",
        patch: (value) => ({
          ...value,
          preflight: { ...(value["preflight"] as object), scenario: { ...((value["preflight"] as Record<string, unknown>)["scenario"] as object), sha256: "1".repeat(64) } },
        }),
      },
      {
        name: "artifacts path",
        patch: (value) => ({ ...value, artifacts: { ...(value["artifacts"] as object), reportPath: "/mnt/tmp/elsewhere/report.json" } }),
      },
      { name: "schema version", patch: (value) => ({ ...value, reportSchemaVersion: 1 }) },
      { name: "verdict", patch: (value) => ({ ...value, verdict: "VIOLATION" }) },
    ];
    for (const entry of cases) {
      const written = await writeReal();
      try {
        mutate(written.input.layout.reportPath, entry.patch);
        assert.throws(() => verifyReportV2Artifacts(written.input.layout, written.input), namedWriteRefusal, entry.name);
      } finally {
        written.fixture.dispose();
      }
    }
  })();
});

test("an identity rewritten consistently on disk is still refused: the anchor is memory", () => {
  return (async () => {
    const written = await writeReal();
    try {
      // Both copies of the identity are rewritten to the *same* new value, so the
      // report is internally consistent and every other check would pass. What
      // refuses it is the comparison with the identity that was in memory when the
      // run happened - which is the whole point of the read-back (#42 section 4).
      mutate(written.input.layout.reportPath, (value) => {
        const scenario = { ...(value["scenario"] as Record<string, unknown>), sha256: "9".repeat(64) };
        const preflight = value["preflight"] as Record<string, unknown>;
        return { ...value, scenario, preflight: { ...preflight, scenario } };
      });
      assert.throws(
        () => verifyReportV2Artifacts(written.input.layout, written.input),
        (error: unknown) => {
          const refusal = writeRefusalOf(error);
          // Named precisely: the *scenario* half must be the one that refuses, not the
          // preflight copy falling through to the same conclusion. Two checks that can
          // only fire together are one check with extra code.
          assert.ok(
            refusal.problems.some((problem) => problem.includes("the recorded scenario identity is not the one this run read")),
            `expected the scenario-identity anchor to be named, saw ${JSON.stringify(refusal.problems)}`,
          );
          return true;
        },
      );
    } finally {
      written.fixture.dispose();
    }
  })();
});

test("a corrupted trace or summary is refused, never silently accepted", () => {
  return (async () => {
    const trace = await writeReal();
    try {
      writeFileSync(trace.input.layout.tracePath, "");
      assert.throws(() => verifyReportV2Artifacts(trace.input.layout, trace.input), /trace\.jsonl/u);
    } finally {
      trace.fixture.dispose();
    }
    const heading = await writeReal();
    try {
      writeFileSync(heading.input.layout.summaryPath, "not a summary\n");
      assert.throws(() => verifyReportV2Artifacts(heading.input.layout, heading.input), /summary\.md/u);
    } finally {
      heading.fixture.dispose();
    }
  })();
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

test("the read-back compares the in-memory identity, never a re-read of the scenario", () => {
  return (async () => {
    const written = await writeReal();
    try {
      // The scenario file changes on disk *after* the run. The evidence of the run
      // that happened must not move: a read-back that re-hashed the file would now
      // reject its own report.
      const scenarioPath = written.input.report.scenario.path;
      writeFileSync(scenarioPath, `${JSON.stringify({ contractVersion: 2 }, null, 2)}\n`);
      verifyReportV2Artifacts(written.input.layout, written.input);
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
