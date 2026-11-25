/**
 * Where the default evidence root lands (pi-workflow-simulator#105).
 *
 * A simulation writes its three files into the working tree of the project it is
 * simulating. While the default root was `<cwd>/artifacts/runs`, every consumer
 * repository that ran the simulator through its own pre-dispatch gate inherited a
 * directory its `biome check .` and `knip` refused (infra#46: 11 repositories, one
 * ignore-patch dialect each). The root therefore moved to `<cwd>/.pi/artifacts/runs`,
 * under the orchestration-carrier directory a consuming repository already ignores.
 *
 * Five facts are pinned here, because five of them can be true in prose and false on
 * disk:
 *
 * - **G1** the model-visible tool description quotes the root the layout module
 *   defines - a description that hard-codes a path is the tool telling the model
 *   something the writer does not do;
 * - **G2** a default run lands under `.pi/artifacts/runs` with all three files, and
 *   the pre-#105 root is not created at all (the negative half is what a "the new
 *   directory exists" assertion cannot see);
 * - **G3** one run writes one directory: an explicit `artifactsRoot` override is
 *   honoured and the default root is not written as well, so "kept the old path for
 *   compatibility" cannot pass quietly;
 * - **G5** the repository's own `biome` configuration ignores the artifacts tree
 *   (biome does not read `.gitignore`) while `.pi/workflows` - the orchestration
 *   carrier that is tracked on purpose - stays checkable;
 * - **G6** `.gitignore` ignores *both* artifact roots - the shipped one and the
 *   abandoned `<root>/artifacts/runs` whose 29M of reports are still on disk - without
 *   widening to the whole `artifacts/` directory. #105 replaced the old rule instead of
 *   keeping it beside the new one, which left that debris untracked *and* unignored: one
 *   `git add -A` by any later lane would have committed it (host review on #105).
 *
 * This file lives in `test/e2e/` rather than `test/guards/` for one measured reason:
 * `tsconfig.strict.json` compiles `test/guards/**` with `exactOptionalPropertyTypes`, and
 * importing the run pipeline from there drags the byte-frozen vendor reader
 * (`src/vendor/pi-subagents/**`, digest-guarded, not editable here) into that program,
 * where it does not type-check. The guards are end-to-end by nature anyway: G2 and G3
 * drive the same `simulateJson` entry the CLI and the tool use, against real bytes.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { ARTIFACTS_SUBDIR, artifactsRootFor } from "../../src/report/layout.ts";
import { createSimulateWorkflowTool } from "../../src/extension/tool.ts";
import { simulateJson } from "../../src/cli/json-simulation.ts";
import { DRAFT_SINGLE, PINNED_NOW, PINNED_RUN_ID, makeV2Fixture } from "../report/v2-fixtures.ts";

/** Repository root, derived from this file's own location (never `process.cwd()`). */
const REPO_ROOT = join(import.meta.dirname, "..", "..");

/** Temporary roots; the project forbids `/tmp`, so every scratch tree lives here. */
const TMP_BASE = "/mnt/tmp";

/** The decided default, as the issue states it (pi-workflow-simulator#105). */
const DECIDED_ROOT = ".pi/artifacts/runs";

/** The pre-#105 default: kept only as the negative control, never as a writer's root. */
const LEGACY_ROOT = "artifacts";

/** Every file with this name under `dir`, recursively - the census a count needs. */
function filesNamedUnder(dir: string, name: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesNamedUnder(path, name));
    else if (entry.name === name) found.push(path);
  }
  return found;
}

test("G1 the tool description quotes the artifact root the layout defines", () => {
  assert.equal(ARTIFACTS_SUBDIR, DECIDED_ROOT, "the default evidence root moved under .pi (pi-workflow-simulator#105)");
  const description = createSimulateWorkflowTool().description;
  // The shape of the path is one fact: the root AND the segments below it.
  assert.ok(
    description.includes(`under ${ARTIFACTS_SUBDIR}/<sourceKind>/<scenario-ref>/<scenarioSha>/<targetSha>/<run-id>/`),
    "the tool description must name the root the writer uses, got: " + description,
  );
  // ...and it is the *only* copy of that path in the text: removing every occurrence of
  // the constant must leave no artifact path behind. A hard-coded root fails here even
  // when it happens to be spelled correctly.
  const withoutConstant = description.split(ARTIFACTS_SUBDIR).join("\u0000");
  assert.equal(withoutConstant.includes("artifacts/runs"), false, "the description carries a second literal of the root: " + description);
});

test("G2 a default run lands under <cwd>/.pi/artifacts/runs and never under <cwd>/artifacts", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const outcome = await fixture.simulate({ relativePath: DRAFT_SINGLE });
    assert.equal(outcome.exitCode, 0, outcome.message);
    const artifacts = outcome.artifacts;
    assert.ok(artifacts !== null, "a green run writes its evidence");

    // The positive half is all three files, so "the root exists" cannot be satisfied by
    // an empty directory left behind by something else.
    for (const path of [artifacts.reportPath, artifacts.tracePath, artifacts.summaryPath]) assert.ok(existsSync(path), path);

    // The negative half is the load-bearing one (pi-workflow-simulator#105): reverting the
    // constant to the pre-#105 value must red *this* line, not merely a path comparison.
    assert.equal(existsSync(join(fixture.base.cwd, LEGACY_ROOT)), false, "a default run must not write <cwd>/artifacts");

    const root = artifactsRootFor(fixture.base.cwd);
    assert.equal(root, join(fixture.base.cwd, DECIDED_ROOT), "the default root is <cwd>/.pi/artifacts/runs");
    const inside = relative(root, artifacts.reportPath);
    assert.equal(inside.startsWith(".."), false, "the report is under the default root, got " + artifacts.reportPath);
    assert.equal(filesNamedUnder(root, "report.json").length, 1, "one run, one report under the default root");
  } finally {
    fixture.dispose();
  }
});

test("G3 an artifactsRoot override is honoured and the default root is not written as well", async () => {
  const fixture = makeV2Fixture();
  const override = mkdtempSync(join(TMP_BASE, "pws-artifacts-override-"));
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const shared = {
      scenarioPath: fixture.base.pathOf(DRAFT_SINGLE),
      cwd: fixture.base.cwd,
      homeDir: fixture.base.homeDir,
      env: {},
      packageRoot: fixture.packageRoot,
      runId: PINNED_RUN_ID,
      now: PINNED_NOW,
    };
    const byDefault = await simulateJson(shared);
    const byOverride = await simulateJson({ ...shared, artifactsRoot: override });
    assert.equal(byDefault.exitCode, 0, byDefault.message);
    assert.equal(byOverride.exitCode, 0, byOverride.message);
    assert.ok(byOverride.artifacts !== null);

    // The override is still supported: the caller's root holds the run, in the same
    // five-segment shape the default root would have used.
    const root = artifactsRootFor(fixture.base.cwd);
    assert.equal(existsSync(byOverride.artifacts.reportPath), true, "the override root holds the report");
    assert.equal(relative(override, byOverride.artifacts.reportPath).startsWith(".."), false, "the report is under the requested root");
    assert.equal(
      relative(root, byDefault.artifacts?.reportPath ?? "").replace(root, ""),
      relative(override, byOverride.artifacts.reportPath).replace(override, ""),
      "the override changes the root, not the layout below it",
    );

    // ...and it did not also write the default root: one run, one directory. A
    // compatibility double-write shows up as a second report here.
    assert.equal(filesNamedUnder(root, "report.json").length, 1, "the override run must not be copied into the default root");
    assert.equal(existsSync(join(fixture.base.cwd, LEGACY_ROOT)), false, "no run may write <cwd>/artifacts");
  } finally {
    rmSync(override, { recursive: true, force: true });
    fixture.dispose();
  }
});

/** What `git check-ignore` answers for one path, and which rule produced that answer. */
interface IgnoreVerdict {
  readonly ignored: boolean;
  /** `<source>:<line>:<pattern>` from `git check-ignore -v`; "" when no rule matched. */
  readonly rule: string;
}

/**
 * Ask git - not the `.gitignore` text - whether `path` would be committed.
 *
 * `git check-ignore` is the resolver `git add` itself uses, so this measures the fact
 * rather than a spelling of it. Exit 0 means ignored, 1 means not ignored; anything else
 * (not a work tree, no `git` on PATH, unreadable config) throws, because a guard that
 * cannot see the fact must not report it green, and a textual fallback would assert
 * exactly the spelling this fact is not about.
 */
function ignoreVerdict(path: string): IgnoreVerdict {
  const run = spawnSync("git", ["check-ignore", "-v", "--", path], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  if (run.error !== undefined) {
    throw new Error(`git is required to read .gitignore behaviour: ${run.error.message}`);
  }
  const out = run.stdout.trim();
  if (run.status !== 0 && run.status !== 1) {
    throw new Error(`git check-ignore ${path} failed with ${String(run.status)}: ${out}${run.stderr}`);
  }
  return { ignored: run.status === 0, rule: out.split("\t")[0] ?? "" };
}

/** The winning rule must be this repository's own `.gitignore`, not a personal exclude file. */
function assertRepositoryRule(verdict: IgnoreVerdict, path: string): void {
  const source = verdict.rule.split(":")[0] ?? "";
  assert.ok(
    source.endsWith(".gitignore") && !source.startsWith("/"),
    `${path} must be ignored by a .gitignore inside the repository: ${verdict.rule}`,
  );
}

test("G6 .gitignore keeps both artifact roots ignored - the shipped one and the abandoned debris", () => {
  // The shipped root. `knip` reads `.gitignore`, so this rule is also what keeps a run's
  // evidence out of the unused-file census (biome needs its own copy of the fact; see G5).
  const shippedPath = ".pi/artifacts/runs/probe/report.json";
  const shipped = ignoreVerdict(shippedPath);
  assert.equal(shipped.ignored, true, `${shippedPath} must stay ignored: ${shipped.rule}`);
  assertRepositoryRule(shipped, shippedPath);

  // The abandoned root: the load-bearing half. Deleting this rule is the regression this
  // guard exists for, and it reds here, not in a path comparison.
  const legacyPath = "artifacts/runs/probe/report.json";
  const legacy = ignoreVerdict(legacyPath);
  assert.equal(
    legacy.ignored,
    true,
    `${legacyPath} must stay ignored while the debris is on disk: ${legacy.rule}`,
  );
  assertRepositoryRule(legacy, legacyPath);

  // Narrow, not a grab bag: the rule has to be `artifacts/runs/` and not the whole
  // `artifacts/` directory, so a blanket rule standing in for the real one shows up here.
  const siblingPath = "artifacts/probe-not-a-run.json";
  const sibling = ignoreVerdict(siblingPath);
  assert.equal(
    sibling.ignored,
    false,
    `the ignore must stay narrow (artifacts/runs/): ${sibling.rule}`,
  );

  // The control: a harness that answers "ignored" to everything - wrong cwd, another
  // repository, a blanket pattern - would satisfy both probes above vacuously, so a
  // tracked source file has to stay committable.
  const trackedPath = "src/index.ts";
  const tracked = ignoreVerdict(trackedPath);
  assert.equal(
    tracked.ignored,
    false,
    `${trackedPath} is tracked and must stay committable: ${tracked.rule}`,
  );
});

/** The shipped biome entry point; the wrapper resolves its own platform binary. */
const BIOME = createRequire(import.meta.url).resolve("@biomejs/biome/bin/biome");

/** `biome check .` in `cwd`, with the config the repository ships there. */
function biomeCheck(cwd: string): { readonly status: number | null; readonly output: string } {
  const run = spawnSync(process.execPath, [BIOME, "check", "."], { cwd, encoding: "utf8" });
  if (run.error !== undefined) throw run.error;
  return { status: run.status, output: run.stdout + run.stderr };
}

/** A file both formatters and linters refuse, so "was it scanned" is observable. */
const DIRTY = '{ "b":1,   "a":2 }\n';

test("G5 biome ignores the artifacts tree under .pi and still scans .pi/workflows", () => {
  const shipped = JSON.parse(readFileSync(join(REPO_ROOT, "biome.json"), "utf8")) as { files: { ignore: string[] } };
  // The declared rule is the narrow one. A blanket ".pi" would hide the orchestration
  // carrier `.pi/workflows`, which is tracked on purpose; the behavioural half below
  // is what makes that a measurement instead of an opinion.
  assert.ok(shipped.files.ignore.includes(".pi/artifacts"), "biome.json#files.ignore must name .pi/artifacts: " + JSON.stringify(shipped.files.ignore));
  assert.equal(shipped.files.ignore.includes(".pi"), false, "a blanket .pi ignore would hide .pi/workflows");

  const scaffold = mkdtempSync(join(TMP_BASE, "pws-biome-selfpollution-"));
  try {
    // The evidence shape a real run leaves behind, plus the carrier file next to it.
    const evidenceDir = join(scaffold, ".pi", "artifacts", "runs", "catalog", "family--case", "a".repeat(64), "b".repeat(64), "run-1");
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(join(evidenceDir, "report.json"), DIRTY);
    mkdirSync(join(scaffold, ".pi", "workflows"), { recursive: true });
    writeFileSync(join(scaffold, ".pi", "workflows", "probe.json"), DIRTY);

    // The shipped configuration: biome scans `.pi` (it names the carrier file) and skips
    // the artifacts tree (it never names the report).
    writeFileSync(join(scaffold, "biome.json"), readFileSync(join(REPO_ROOT, "biome.json")));
    const configured = biomeCheck(scaffold);
    assert.equal(configured.status, 1, "the carrier probe must be refused, or biome scanned nothing: " + configured.output);
    assert.ok(configured.output.includes("probe.json"), "biome must still scan .pi/workflows: " + configured.output);
    assert.equal(configured.output.includes("report.json"), false, "biome must not scan the artifacts tree: " + configured.output);

    // With no artifacts rule at all the same bytes are named: the ignore is load-bearing,
    // not an accident of biome skipping dot-directories.
    writeFileSync(
      join(scaffold, "biome.json"),
      JSON.stringify({ ...shipped, files: { ...shipped.files, ignore: ["dist", "node_modules"] } }, null, 2),
    );
    const unguarded = biomeCheck(scaffold);
    assert.ok(unguarded.output.includes("report.json"), "without the ignore biome must name the report: " + unguarded.output);
  } finally {
    rmSync(scaffold, { recursive: true, force: true });
  }
});
