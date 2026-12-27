import test from "node:test";
import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import { ARTIFACTS_SUBDIR, artifactsRootFor, newRunId, reportLayout } from "../../src/report/layout.ts";

/**
 * Artifact layout (pi-workflow-simulator#20 item 1, design #7 section 3).
 *
 * The layout is a contract with a human: the directory says which scenario, which
 * target bytes and which run, in that order, and every path is absolute so a report
 * can be opened from anywhere.
 */
const ROOT = "/mnt/tmp/pws-layout/.pi/artifacts/runs";
const DIGEST = "c".repeat(64);

test("the default root is <cwd>/.pi/artifacts/runs and must be absolute", () => {
  assert.equal(artifactsRootFor("/mnt/tmp/project"), `/mnt/tmp/project/${ARTIFACTS_SUBDIR}`);
  assert.equal(ARTIFACTS_SUBDIR, ".pi/artifacts/runs");
  assert.throws(() => artifactsRootFor("relative/project"), /absolute/u);
});

test("the scenario id keeps ordinary names and never becomes a path", () => {
  // #95 fix round 1: scenarioIdFor is module-internal; it is observable as the first
  // path segment reportLayout builds, so the same five cases go through that entry.
  const idOf = (scenarioPath: string): string => reportLayout({ root: ROOT, scenarioPath, targetDigest: DIGEST, runId: "run-1" }).scenarioId;
  assert.equal(idOf("/mnt/tmp/scenarios/captured.ts"), "captured");
  assert.equal(idOf("/mnt/tmp/scenarios/r1 retry-loses-context.ts"), "r1-retry-loses-context");
  assert.equal(idOf("/mnt/tmp/scenarios/dots./../evil.ts"), "evil");
  assert.equal(idOf("/mnt/tmp/scenarios/..ts"), "scenario", "a stem of dots must not name a directory");
  assert.equal(idOf("/mnt/tmp/scenarios/名前.ts"), "scenario", "a fully non-ASCII name falls back instead of vanishing");
});

test("the run id is chronological and never one path segment short of unique", () => {
  assert.equal(newRunId(new Date("2026-11-10T04:01:02.345Z"), "1a2b3c4d"), "20261110T040102345Z-1a2b3c4d");
  const first = newRunId();
  const second = newRunId();
  assert.notEqual(first, second, "two runs in the same millisecond must not share a directory");
  assert.match(first, /^[0-9]{8}T[0-9]{9}Z-[0-9a-f]{8}$/u);
});

test("the three artifact paths live under scenario id / target digest / run id", () => {
  const layout = reportLayout({ root: ROOT, scenarioPath: "/mnt/tmp/scenarios/captured.ts", targetDigest: DIGEST, runId: "run-1" });
  assert.equal(layout.dir, `${ROOT}/captured/${DIGEST}/run-1`);
  // The three file names are asserted as literals instead of through the map that
  // produces them (pi-workflow-simulator#95 wave 9: the V1 writer, the map's only
  // product consumer, retired with the other V1 builders). Reading them back off the
  // layout is the stronger direction - it pins the bytes a reader will find on disk.
  assert.deepEqual(
    [layout.reportPath, layout.tracePath, layout.summaryPath],
    [`${layout.dir}/report.json`, `${layout.dir}/trace.jsonl`, `${layout.dir}/summary.md`],
  );
  for (const path of [layout.dir, layout.reportPath, layout.tracePath, layout.summaryPath]) assert.ok(isAbsolute(path), path);
});

test("a layout refuses a fake digest, a relative root and a run id that is a path", () => {
  const base = { root: ROOT, scenarioPath: "/mnt/tmp/scenarios/captured.ts", targetDigest: DIGEST };
  assert.throws(() => reportLayout({ ...base, targetDigest: "not-a-digest" }), /sha256/u);
  assert.throws(() => reportLayout({ ...base, root: ".pi/artifacts/runs" }), /absolute/u);
  for (const runId of ["", "a/b", "..", ".hidden"]) {
    assert.throws(() => reportLayout({ ...base, runId }), /path segment/u, runId);
  }
});
