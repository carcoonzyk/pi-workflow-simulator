import test from "node:test";
import assert from "node:assert/strict";
import { V2_ARTIFACT_FILE_NAMES, reportLayoutV2, scenarioRefSlug } from "../../src/report/v2/layout.ts";

/**
 * The identity layout (identity #42 section 4; lane A4, ticket #53).
 *
 * `.pi/artifacts/runs/<sourceKind>/<scenario-ref-slug>/<scenarioSha256>/<targetSha256>/<run-id>/`
 * has one segment per fact that must keep two runs apart. Each case below removes
 * one of those facts from the value and requires the directory to move, so "the
 * path encodes the identity" is measured rather than read off the code.
 */
const ROOT = "/mnt/tmp/pws-a4/layout-root";
const SCENARIO_SHA = "a".repeat(64);
const TARGET_SHA = "b".repeat(64);
const RUN_ID = "20260101T000000000Z-deadbeef";

function layoutOf(overrides: { readonly reference?: string; readonly sourceKind?: "draft" | "catalog"; readonly targetSha?: string } = {}) {
  return reportLayoutV2({
    root: ROOT,
    identity: {
      path: "/mnt/tmp/pws-a4/scenarios/catalog/workflow-closeout/lost-verdict.scenario.json",
      contractVersion: 2,
      sha256: SCENARIO_SHA,
      sourceKind: overrides.sourceKind ?? "catalog",
      reference: overrides.reference ?? "workflow-closeout/lost-verdict",
    },
    targetDigest: overrides.targetSha ?? TARGET_SHA,
    runId: RUN_ID,
  });
}

test("the layout is five identity segments plus one run id", () => {
  const layout = layoutOf();
  assert.equal(layout.dir, [ROOT, "catalog", "workflow-closeout--lost-verdict", SCENARIO_SHA, TARGET_SHA, RUN_ID].join("/"));
  assert.deepEqual(
    [layout.reportPath, layout.tracePath, layout.summaryPath],
    [V2_ARTIFACT_FILE_NAMES.report, V2_ARTIFACT_FILE_NAMES.trace, V2_ARTIFACT_FILE_NAMES.summary].map((name) => `${layout.dir}/${name}`),
  );
  assert.deepEqual(
    { sourceKind: layout.sourceKind, refSlug: layout.refSlug, scenarioSha256: layout.scenarioSha256, targetSha256: layout.targetSha256, runId: layout.runId },
    { sourceKind: "catalog", refSlug: "workflow-closeout--lost-verdict", scenarioSha256: SCENARIO_SHA, targetSha256: TARGET_SHA, runId: RUN_ID },
  );
});

test("each identity fact moves the directory it names", () => {
  const base = layoutOf();
  // ① same bytes, different profile: promotion must not share a directory.
  assert.notEqual(layoutOf({ sourceKind: "draft" }).dir, base.dir, "sourceKind is a segment");
  // ② same name, different family.
  assert.notEqual(layoutOf({ reference: "workflow-closeout-2/lost-verdict" }).dir, base.dir, "the family is part of the slug");
  // ③ only the target moved.
  assert.notEqual(layoutOf({ targetSha: "c".repeat(64) }).dir, base.dir, "the target digest is a segment");
  // ④ pack case versus carrier.
  assert.notEqual(scenarioRefSlug("workflow-closeout/carrier--passing"), scenarioRefSlug("workflow-closeout/carrier--failing"));
});

test("the reference slug never leaves its own path segment", () => {
  for (const reference of ["workflow-closeout/lost-verdict", "a.b/c", "a/b--c", "a/../b", "a//b", "/abs/name", "a/\\b"]) {
    const slug = scenarioRefSlug(reference);
    assert.equal(slug.includes("/"), false, `${reference} produced ${slug}`);
    assert.equal(slug.includes("\\"), false, `${reference} produced ${slug}`);
    assert.notEqual(slug, ".");
    assert.notEqual(slug, "..");
  }
  assert.equal(scenarioRefSlug("a//b"), "a--b", "an empty segment collapses instead of becoming a traversal");
  assert.equal(scenarioRefSlug("a/../b"), "a--b", "a dot-only segment contributes nothing, so no traversal survives");
  assert.equal(scenarioRefSlug("a/../b").includes(".."), false);
  assert.equal(scenarioRefSlug(".."), "scenario", "a dot-only reference falls back to a literal, never to the parent directory");
});

test("an unusable layout input is refused instead of being composed", () => {
  const identity = { path: "/mnt/tmp/x/scenarios/catalog/a/b.scenario.json", contractVersion: 2 as const, sha256: SCENARIO_SHA, sourceKind: "catalog" as const, reference: "a/b" };
  assert.throws(() => reportLayoutV2({ root: "relative/root", identity, targetDigest: TARGET_SHA }), /absolute/u);
  assert.throws(() => reportLayoutV2({ root: ROOT, identity, targetDigest: "not-a-digest" }), /sha256/u);
  assert.throws(() => reportLayoutV2({ root: ROOT, identity: { ...identity, sha256: "ABC" }, targetDigest: TARGET_SHA }), /sha256/u);
  assert.throws(() => reportLayoutV2({ root: ROOT, identity, targetDigest: TARGET_SHA, runId: "../escape" }), /one path segment/u);
  assert.throws(() => reportLayoutV2({ root: ROOT, identity, targetDigest: TARGET_SHA, runId: "" }), /one path segment/u);
});

test("the run id is chronological and injectable", () => {
  const early = layoutOf();
  const late = reportLayoutV2({
    root: ROOT,
    identity: { path: "/mnt/tmp/x/scenarios/catalog/a/b.scenario.json", contractVersion: 2, sha256: SCENARIO_SHA, sourceKind: "catalog", reference: "a/b" },
    targetDigest: TARGET_SHA,
    now: new Date("2026-01-02T00:00:00.000Z"),
    suffix: "feedface",
  });
  assert.equal(late.runId, "20260102T000000000Z-feedface");
  assert.ok(late.runId > early.runId, "a later run sorts after an earlier one");
});
