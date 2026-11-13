/**
 * The package-root-relative asset contract (W9/oracle ruling, #38 comment 9655;
 * construction ticket #63).
 *
 * Two profiles, one resolver, and a negative control for every way the shape can
 * be abused. The rule this file enforces end to end:
 *
 * - a **draft** target.path / teeth.controls[].report may be absolute or a
 *   canonical package-relative POSIX path;
 * - a **candidate or catalog** document may only name an asset inside
 *   scenarios/catalog, spelled package-relative;
 * - containment is decided by realpath + path.relative, so no lexical prefix, no
 *   blacklist and no symlink can move the read outside.
 *
 * Every refusal is asserted at its exact JSON pointer, because "invalid somewhere"
 * is what makes a schema regression invisible.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildScenarioPack, compileScenarioCase } from "../../../src/scenario/compile/build.ts";
import { validatePackCaseAgainstProfile } from "../../../src/scenario/compile/pack-schema.ts";
import { packageRootOf, resolveAssetPath } from "../../../src/scenario/compile/path.ts";
import { makeJsonScenarioFixture } from "../json/fixtures.ts";

const TARGET_BYTES = "export default async function run() {\n  return { ok: true };\n}\n";

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function write(root: string, relativePath: string, content: string): string {
  const path = join(root, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

interface DocInput {
  readonly target: { readonly path: string; readonly sha256?: string };
  readonly report?: string;
  readonly teeth?: boolean;
}

/** One minimal envelope; only the asset fields vary between cases. */
function document(input: DocInput): Record<string, unknown> {
  return {
    contractVersion: 2,
    meta: { family: "asset-paths", name: "relative-target", title: "Relative asset resolution" },
    target: { path: input.target.path, sha256: input.target.sha256 ?? sha256(TARGET_BYTES) },
    args: {},
    results: [],
    checks: [{ name: "has-value", predicate: "result.field@1", with: { path: "", op: "exists" } }],
    expect: { verdict: "PASS" },
    ...(input.teeth === true
      ? {
          teeth: {
            controls: [
              {
                kind: "mutation",
                scenario: "asset-paths/relative-target",
                report: input.report ?? "scenarios/catalog/asset-paths/teeth/receipt.json",
                failedChecks: ["has-value"],
              },
            ],
          },
          source: { kind: "incident", issues: ["pi-workflow-simulator#63"] },
          reviewRef: { issue: "pi-workflow-simulator#63", comment: 1 },
        }
      : {}),
  };
}

/** Build a whole pack and return the refusal pointers, or an empty list. */
function packPointers(fixtureRoot: string, relativePath: string, value: Record<string, unknown>): readonly string[] {
  write(fixtureRoot, relativePath, JSON.stringify(value, null, 2) + "\n");
  const outcome = buildScenarioPack({ path: join(fixtureRoot, relativePath) });
  if (outcome.status === "invalid") return outcome.issues.map((issue) => issue.pointer);
  if (outcome.status === "built") return [];
  return ["<usage-error>"];
}

/** Compile one document and return the refusal pointers, or an empty list. */
function pointersOf(fixtureRoot: string, relativePath: string, value: Record<string, unknown>): readonly string[] {
  write(fixtureRoot, relativePath, JSON.stringify(value, null, 2) + "\n");
  const outcome = compileScenarioCase({ path: join(fixtureRoot, relativePath) });
  if (outcome.status === "compiled") return [];
  if (outcome.status === "invalid") return outcome.issues.map((issue) => issue.pointer);
  return ["<usage-error>"];
}

test("a draft keeps the absolute positive control and accepts a package-relative target too", () => {
  const fixture = makeJsonScenarioFixture("pws-asset-draft-");
  try {
    write(fixture.root, "scenarios/drafts/asset-paths/targets/target.mjs", TARGET_BYTES);
    const relativeDoc = document({ target: { path: "scenarios/drafts/asset-paths/targets/target.mjs" } });
    assert.deepEqual(pointersOf(fixture.root, "scenarios/drafts/asset-paths/relative.scenario.json", relativeDoc), []);

    const absoluteDoc = document({ target: { path: join(fixture.root, "scenarios/drafts/asset-paths/targets/target.mjs") } });
    assert.deepEqual(pointersOf(fixture.root, "scenarios/drafts/asset-paths/absolute.scenario.json", absoluteDoc), []);
  } finally {
    fixture.dispose();
  }
});

test("a catalog document refuses an absolute target at /target/path and an absolute report at its control", () => {
  const fixture = makeJsonScenarioFixture("pws-asset-catalog-abs-");
  try {
    write(fixture.root, "scenarios/catalog/asset-paths/targets/target.mjs", TARGET_BYTES);
    write(fixture.root, "scenarios/catalog/asset-paths/teeth/receipt.json", "{}\n");
    const absolute = document({
      target: { path: "/home/someone/else/target.mjs" },
      report: "/mnt/tmp/lanes/other/teeth/receipt.json",
      teeth: true,
    });
    const pointers = pointersOf(fixture.root, "scenarios/catalog/asset-paths/absolute.scenario.json", absolute);
    assert.ok(pointers.includes("/target/path"), "the machine target path must be refused exactly there, saw " + JSON.stringify(pointers));
    assert.ok(
      pointers.includes("/teeth/controls/0/report"),
      "the machine receipt pointer must be refused at its own control, saw " + JSON.stringify(pointers),
    );
  } finally {
    fixture.dispose();
  }
});

test("a catalog document refuses a package-relative path that leaves scenarios/catalog", () => {
  const fixture = makeJsonScenarioFixture("pws-asset-catalog-out-");
  try {
    write(fixture.root, "scenarios/catalog/asset-paths/targets/target.mjs", TARGET_BYTES);
    write(fixture.root, "scenarios/catalog/asset-paths/teeth/receipt.json", "{}\n");
    write(fixture.root, "scenarios/drafts/asset-paths/targets/target.mjs", TARGET_BYTES);
    const outside = document({ target: { path: "scenarios/drafts/asset-paths/targets/target.mjs" }, teeth: true });
    assert.deepEqual(pointersOf(fixture.root, "scenarios/catalog/asset-paths/outside.scenario.json", outside), ["/target/path"]);
  } finally {
    fixture.dispose();
  }
});

test("the segment grammar refuses dot, empty, backslash and drive-letter shapes", () => {
  // The grammar is measured through the resolver the pipeline calls (pi-workflow-simulator#95):
  // a refused shape is a named `invalid-path` problem, not an empty string list, and the
  // accepted shapes resolve to a real file instead of merely returning no complaints.
  const fixture = makeJsonScenarioFixture("pws-asset-grammar-");
  try {
    const documentPath = join(fixture.root, "scenarios/drafts/asset-paths/grammar.scenario.json");
    const refused = ["../x.js", "a/../b.js", "./x.js", "a//b.js", ".", "..", "a/x.js/", "C:/x.js", "a\\b.js"];
    for (const value of refused) {
      const resolution = resolveAssetPath({ scenarioPath: documentPath, value, profile: "draft" });
      assert.equal(resolution.ok, false, value + " must not be a canonical package-relative path");
      if (resolution.ok) continue;
      assert.deepEqual(
        resolution.problems.map((problem) => problem.code),
        ["invalid-path"],
        value + " must be refused by the grammar, naming invalid-path: " + JSON.stringify(resolution.problems),
      );
      assert.notEqual((resolution.problems[0]?.message ?? "").trim(), "", value + " must say why");
    }

    write(fixture.root, "scenarios/catalog/a/targets/target.mjs", TARGET_BYTES);
    write(fixture.root, ".hidden/target.mjs", TARGET_BYTES);
    for (const value of ["scenarios/catalog/a/targets/target.mjs", ".hidden/target.mjs"]) {
      const resolution = resolveAssetPath({ scenarioPath: documentPath, value, profile: "draft" });
      assert.equal(resolution.ok, true, value + " must resolve: " + JSON.stringify(resolution));
    }
  } finally {
    fixture.dispose();
  }
});

test("a draft may not escape the package root, lexically or through a symlink", () => {
  const fixture = makeJsonScenarioFixture("pws-asset-escape-");
  try {
    write(fixture.root, "scenarios/drafts/asset-paths/targets/target.mjs", TARGET_BYTES);
    const documentPath = join(fixture.root, "scenarios/drafts/asset-paths/escape.scenario.json");
    const escaping = join(fixture.root, "..", "outside-target.mjs");
    write(fixture.root, "../outside-target.mjs", TARGET_BYTES);

    const sibling = resolveAssetPath({ scenarioPath: documentPath, value: "scenarios/drafts/asset-paths/targets/target.mjs", profile: "draft" });
    assert.equal(sibling.ok, true, "a plain in-package asset is accepted");

    const lexical = resolveAssetPath({ scenarioPath: documentPath, value: "../outside-target.mjs", profile: "draft" });
    assert.equal(lexical.ok, false, "a dot segment is refused by the grammar before any filesystem read");

    fixture.link(escaping, "scenarios/drafts/asset-paths/targets/link.mjs");
    const symlinked = resolveAssetPath({
      scenarioPath: documentPath,
      value: "scenarios/drafts/asset-paths/targets/link.mjs",
      profile: "draft",
    });
    assert.equal(symlinked.ok, false, "a symlink that resolves outside the package root must be refused");
    if (!symlinked.ok) assert.match(symlinked.problems[0]?.message ?? "", /escapes/);
  } finally {
    fixture.dispose();
  }
});

test("a catalog path whose realpath leaves scenarios/catalog is refused", () => {
  const fixture = makeJsonScenarioFixture("pws-asset-catalog-link-");
  try {
    write(fixture.root, "scenarios/catalog/asset-paths/targets/target.mjs", TARGET_BYTES);
    write(fixture.root, "scenarios/catalog/asset-paths/elsewhere.mjs", TARGET_BYTES);
    write(fixture.root, "scenarios/drafts/asset-paths/targets/target.mjs", TARGET_BYTES);
    const documentPath = join(fixture.root, "scenarios/catalog/asset-paths/link.scenario.json");

    const inside = resolveAssetPath({ scenarioPath: documentPath, value: "scenarios/catalog/asset-paths/elsewhere.mjs", profile: "catalog" });
    assert.equal(inside.ok, true, "this asset really lives inside scenarios/catalog");

    fixture.link(
      join(fixture.root, "scenarios/drafts/asset-paths/targets/target.mjs"),
      "scenarios/catalog/asset-paths/targets/out.mjs",
    );
    const escaped = resolveAssetPath({ scenarioPath: documentPath, value: "scenarios/catalog/asset-paths/targets/out.mjs", profile: "catalog" });
    assert.equal(escaped.ok, false, "a catalog-relative path whose realpath leaves the catalog must be refused");
    if (!escaped.ok) assert.match(escaped.problems[0]?.message ?? "", /escapes/);
  } finally {
    fixture.dispose();
  }
});

test("a missing file and a directory are two named refusals", () => {
  const fixture = makeJsonScenarioFixture("pws-asset-missing-");
  try {
    write(fixture.root, "scenarios/drafts/asset-paths/targets/target.mjs", TARGET_BYTES);
    mkdirSync(join(fixture.root, "scenarios/drafts/asset-paths/targets/dir.mjs"), { recursive: true });
    const documentPath = join(fixture.root, "scenarios/drafts/asset-paths/missing.scenario.json");

    const missing = resolveAssetPath({ scenarioPath: documentPath, value: "scenarios/drafts/asset-paths/targets/nope.mjs", profile: "draft" });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.problems[0]?.code, "unreadable-source");

    const directory = resolveAssetPath({ scenarioPath: documentPath, value: "scenarios/drafts/asset-paths/targets/dir.mjs", profile: "draft" });
    assert.equal(directory.ok, false);
    if (!directory.ok) assert.equal(directory.problems[0]?.code, "invalid-path");
  } finally {
    fixture.dispose();
  }
});

test("the package root is derived from the profile directory, never from the cwd", () => {
  assert.equal(packageRootOf("/repo/scenarios/catalog/family/doc.scenario.json"), "/repo");
  assert.equal(packageRootOf("/repo/scenarios/drafts/x/doc.scenario.json"), "/repo");
  assert.equal(packageRootOf("/repo/scenarios/candidates/x/doc.scenario.json"), "/repo");
  assert.equal(packageRootOf("/repo/test/fixtures/doc.scenario.json"), null);
  assert.equal(packageRootOf("/repo/scenarios/other/doc.scenario.json"), null);
});

test("a catalog pack refuses both machine paths at their own pointers", () => {
  const fixture = makeJsonScenarioFixture("pws-asset-pack-abs-");
  try {
    write(fixture.root, "scenarios/catalog/asset-paths/targets/target.mjs", TARGET_BYTES);
    const shared = {
      results: [],
      checks: [{ name: "has-value", predicate: "result.field@1", with: { path: "", op: "exists" } }],
      expect: { verdict: "PASS" },
    };
    const pack = {
      contractVersion: 2,
      meta: {
        family: "asset-paths",
        carrier: "relative-target",
        title: "Relative asset resolution",
        source: { kind: "incident", issues: ["pi-workflow-simulator#63"] },
        reviewRef: { issue: "pi-workflow-simulator#63", comment: 1 },
      },
      target: { path: "/home/someone/else/target.mjs", sha256: sha256(TARGET_BYTES) },
      args: {},
      cases: [
        {
          name: "absolute-report",
          title: "The receipt pointer is a machine path",
          ...shared,
          teeth: {
            controls: [
              {
                kind: "mutation",
                scenario: "asset-paths/relative-target",
                report: "/mnt/tmp/lanes/other/teeth/receipt.json",
                failedChecks: ["has-value"],
              },
            ],
          },
        },
        {
          name: "relative-report",
          title: "The receipt pointer is a published asset",
          ...shared,
          teeth: {
            controls: [
              {
                kind: "mutation",
                scenario: "asset-paths/relative-target",
                report: "scenarios/catalog/asset-paths/teeth/receipt.json",
                failedChecks: ["has-value"],
              },
            ],
          },
        },
      ],
    };
    // The envelope is validated before any case, so the two refusals are observed
    // one at a time: a broken target never masks a broken receipt and vice versa.
    const envelope = packPointers(fixture.root, "scenarios/catalog/asset-paths/absolute.pack.json", pack);
    assert.ok(envelope.includes("/target/path"), "the pack target must be refused at /target/path, saw " + JSON.stringify(envelope));

    // The case validator is what a promotion reads case by case, and its pointer
    // must address the pack file: /cases/<i> is not optional.
    const [absoluteCase, legalCase] = pack.cases as Record<string, unknown>[];
    assert.ok(absoluteCase !== undefined && legalCase !== undefined);
    const refused = validatePackCaseAgainstProfile("catalog", absoluteCase, 0).map((issue) => issue.pointer);
    assert.deepEqual(refused, ["/cases/0/teeth/controls/0/report"], "the receipt pointer must be refused at its own case");
    assert.deepEqual(
      validatePackCaseAgainstProfile("catalog", legalCase, 1).map((issue) => issue.pointer),
      [],
      "a legal sibling case must not be blamed",
    );
  } finally {
    fixture.dispose();
  }
});
