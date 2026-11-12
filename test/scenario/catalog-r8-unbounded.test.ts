/**
 * R8's unbounded form, as published evidence (ticket #63, review round 2 blocker B1
 * item 3; supervisor ruling 9670 task 2).
 *
 * The retired TypeScript test proved one thing about the unbounded review loop that
 * nothing else can: the run ends because the **world** runs out of described
 * launches (`SIMULATION_ERROR` + `unknown-call`), not because a timer fired. That
 * distinction is what forbids a wall clock inside the simulator, so it has to stay
 * checkable - and the frozen target it needs (`targets/unbounded-review.js`) shipped
 * in the package with no document and no test naming it, which is exactly the
 * "shipped but unreferenced" hole the reviewer rejected.
 *
 * The asset now has one documented home: a published witness in the R8 family. This
 * file reads that document (never a fixture of its own), runs it through the product
 * pipeline, and asserts the exhaustion semantics. Deleting the witness, or dropping
 * the asset from the package, reds here by name.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogDocuments } from "../../src/catalog/documents.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import { renderAgentFile } from "../agents/fixtures.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CATALOG_ROOT = join(ROOT, "scenarios", "catalog");
const WITNESS = "scenarios/catalog/review-loop-budget/witnesses/witness-unbounded-rounds.scenario.json";
const UNBOUNDED_ASSET = "scenarios/catalog/review-loop-budget/targets/unbounded-review.js";

function sha256Of(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

interface PublishedWitness {
  readonly path: string;
  readonly target: { readonly path: string; readonly sha256: string };
  readonly document: Record<string, unknown>;
}

/** Every catalog document that points at the given target path. */
function documentsPointingAt(targetPath: string): readonly string[] {
  const found: string[] = [];
  for (const document of catalogDocuments(CATALOG_ROOT)) {
    const rel = document.slice(ROOT.length + 1);
    const doc = JSON.parse(readFileSync(document, "utf8")) as Record<string, unknown>;
    const targets: unknown[] = [doc["target"]];
    for (const entry of (doc["cases"] as Record<string, unknown>[] | undefined) ?? []) targets.push(entry["target"]);
    const points = targets.some((target) => (target as { path?: unknown } | undefined)?.path === targetPath);
    if (points) found.push(rel);
  }
  return found;
}

function readWitness(): PublishedWitness | null {
  const absolute = join(ROOT, WITNESS);
  if (!existsSync(absolute)) return null;
  const document = JSON.parse(readFileSync(absolute, "utf8")) as Record<string, unknown>;
  return { path: WITNESS, target: document["target"] as PublishedWitness["target"], document };
}

/** A project root every run shares: its own agents and home, with an explicit empty env. */
function makeRoot(): { readonly cwd: string; readonly homeDir: string; dispose(): void } {
  const root = mkdtempSync("/mnt/tmp/pws-r8-unbounded-");
  const cwd = join(root, "work", "project");
  const homeDir = join(root, "home");
  mkdirSync(join(cwd, ".pi", "agents"), { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  for (const name of ["worker", "reviewer", "oracle", "merger", "delegate"]) {
    writeFileSync(join(cwd, ".pi", "agents", name + ".md"), renderAgentFile([["name", name], ["description", name + " role for the R8 rerun."]]));
  }
  return { cwd, homeDir, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

async function runWitness(witness: PublishedWitness) {
  const root = makeRoot();
  try {
    const outcome = await runJsonScenarioCase({ path: join(ROOT, witness.path), cwd: root.cwd, homeDir: root.homeDir, env: {} });
    if (outcome.status !== "ran") assert.fail("the published R8 witness did not run: " + JSON.stringify(outcome).slice(0, 600));
    return outcome.result.run;
  } finally {
    root.dispose();
  }
}

test("the R8 family publishes the unbounded form, and the frozen asset has exactly one documented home", () => {
  const witness = readWitness();
  assert.ok(witness !== null, WITNESS + " is missing: the unbounded target would ship with no document naming it");
  assert.equal(witness.target.path, UNBOUNDED_ASSET, "the witness must simulate the frozen unbounded asset");
  assert.equal(existsSync(join(ROOT, UNBOUNDED_ASSET)), true, UNBOUNDED_ASSET + " must ship with the catalog");
  assert.equal(witness.target.sha256, sha256Of(readFileSync(join(ROOT, UNBOUNDED_ASSET))), "the witness must declare the digest of the bytes it simulates");
  assert.deepEqual(
    documentsPointingAt(UNBOUNDED_ASSET),
    [WITNESS],
    "the asset is referenced by exactly one published document (no orphan asset, no second undeclared copy of the claim)",
  );
});

test("the unbounded form ends as SIMULATION_ERROR on an unknown call - never on a timer", async () => {
  const witness = readWitness();
  if (witness === null) assert.fail(WITNESS + " is missing");
  const run = await runWitness(witness);

  assert.equal(run.verdict, "SIMULATION_ERROR", "an exhausted world is a simulation error, not a pass and not a violation");
  assert.equal(run.execution.outcome, "simulation-error", "the execution boundary agrees with the verdict");
  assert.deepEqual(run.faults.map((fault) => fault.code), ["unknown-call"], "the end is a runner fault about a launch the table never described");
  assert.equal(run.faults.some((fault) => fault.code === "watchdog"), false, "a watchdog fault would prove the simulator waited on a wall clock; #28 forbids that");
  assert.match(run.faults[0]?.message ?? "", /u-w4@1/u, "the fault names the fourth round, the launch the table never funded");
  assert.equal(run.expectation.matched, true, "the published expectation is what the run answers: " + JSON.stringify(run.expectation));
  assert.deepEqual(
    run.checks.filter((check) => check.status !== "passed"),
    [],
    "the funded rounds really ran, so no check may red: " + JSON.stringify(run.checks.filter((check) => check.status !== "passed")),
  );
});

test("the fourth launch still lands as evidence instead of vanishing with the fault", async () => {
  const witness = readWitness();
  if (witness === null) assert.fail(WITNESS + " is missing");
  const run = await runWitness(witness);

  assert.deepEqual(
    run.calls.map((call) => [call.key, call.outcome]),
    [
      ["u-w1", "fulfilled"],
      ["u-r1", "fulfilled"],
      ["u-w2", "fulfilled"],
      ["u-r2", "fulfilled"],
      ["u-w3", "fulfilled"],
      ["u-r3", "fulfilled"],
      ["u-w4", "rejected"],
    ],
    "three funded rounds plus the refused fourth launch: the loop is unbounded, the world is not",
  );
});
