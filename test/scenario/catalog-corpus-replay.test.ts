/**
 * The published corpus replays its own expectations (pi-workflow-simulator#68 item 5).
 *
 * This file is the behavioural replacement for the two TypeScript differentials C5
 * deleted (r9-r13-pack-differential.test.ts, r14-r15-pack-migration.test.ts). Those
 * compared each case against its TypeScript leg on four axes; with the legs deleted
 * there is nothing to compare *to*, and a guard that quietly shrank to "the documents
 * validate" would be the archetype of a guard that stops guarding.
 *
 * What is still checkable - and is what the differential's green half really proved -
 * is that every published case **runs** and **lands on the verdict and failure set it
 * declares**. So the domain is the whole published catalog (walked from the tree, not
 * listed here): every carrier case of all ten families, including the 25 R9-R13 legs
 * and the 30 R14/R15 legs whose TS side is gone. A case that silently loses an
 * assertion no longer reds on the missing assertion; it reds here, because its own
 * declared failure set is what the run has to reproduce.
 *
 * The CLI/Codemode half is the second claim the ticket makes: a representative case
 * from four different families must run identically on both delivery surfaces.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../src/cli/index.ts";
import { createSimulateWorkflowTool } from "../../src/extension/index.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import { PINNED_NOW, PINNED_RUN_ID } from "../report/v2-fixtures.ts";
import { makeRunRoot, ROOT } from "./r9-r13-pack.ts";

const CATALOG = join(ROOT, "scenarios", "catalog");
/** Directories inside a family that carry evidence, not carriers. */
const NON_CARRIER = new Set(["witnesses", "teeth", "targets", "provenance"]);

interface PublishedCase {
  /** Repository-relative POSIX path of the carrier document. */
  readonly relative: string;
  /** Pack case name; null for a single-scenario document. */
  readonly caseName: string | null;
  readonly reference: string;
  readonly verdict: string;
  readonly failedChecks: readonly string[];
}

/** Walks the published catalog: the domain is the tree, not a list kept next to it. */
function publishedCases(): PublishedCase[] {
  const found: PublishedCase[] = [];
  const visit = (dir: string, family: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!NON_CARRIER.has(entry.name)) visit(path, family);
        continue;
      }
      if (!entry.name.endsWith(".scenario.json") && !entry.name.endsWith(".pack.json")) continue;
      const document = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      const relative = path.slice(ROOT.length + 1).split("\\").join("/");
      const meta = document["meta"] as Record<string, unknown>;
      const name = String(meta["carrier"] ?? meta["name"] ?? "");
      const cases = document["cases"] as readonly Record<string, unknown>[] | undefined;
      if (cases === undefined) {
        const expect = document["expect"] as { verdict: string; failedChecks?: readonly string[] };
        found.push({ relative, caseName: null, reference: family + "/" + name, verdict: expect.verdict, failedChecks: expect.failedChecks ?? [] });
        continue;
      }
      for (const entryCase of cases) {
        const expect = entryCase["expect"] as { verdict: string; failedChecks?: readonly string[] };
        const caseName = String(entryCase["name"]);
        found.push({
          relative,
          caseName,
          reference: family + "/" + name + "--" + caseName,
          verdict: expect.verdict,
          failedChecks: expect.failedChecks ?? [],
        });
      }
    }
  };
  for (const family of readdirSync(CATALOG, { withFileTypes: true })) {
    if (!family.isDirectory()) continue;
    visit(join(CATALOG, family.name), family.name);
  }
  return found.sort((left, right) => (left.reference + left.relative).localeCompare(right.reference + right.relative));
}

const CORPUS = publishedCases();
const root = makeRunRoot();

test.after(() => {
  root.dispose();
});

test("the corpus is the whole published catalog, not a sample", () => {
  // Non-vacuous: the guard must see every case of every family, including the families
  // whose TypeScript side C5 deleted.
  assert.ok(CORPUS.length >= 60, "the published corpus must be at least 60 cases, saw " + String(CORPUS.length));
  const families = new Set(CORPUS.map((entry) => entry.relative.split("/")[2]));
  assert.ok(families.size >= 10, "all ten families must be replayed, saw " + String(families.size));
  for (const family of ["round-loop-gating", "governed-lane-barrier", "workflow-verdict-routing"]) {
    assert.ok(families.has(family), family + " is a family whose TypeScript legs were retired; it must still be replayed");
  }
});

for (const entry of CORPUS) {
  test("replays its own expectation: " + entry.reference, async () => {
    const outcome = await runJsonScenarioCase({
      path: join(ROOT, entry.relative),
      ...(entry.caseName === null ? {} : { case: entry.caseName }),
      cwd: root.cwd,
      homeDir: root.homeDir,
      env: {},
    });
    assert.equal(outcome.status, "ran", entry.relative + ": the case must run, not be refused");
    if (outcome.status !== "ran") return;
    const run = outcome.result.run;
    assert.equal(run.preflight.status, "ok", entry.reference + ": the preflight must be ok");
    assert.equal(run.verdict, entry.verdict, entry.reference + ": the verdict the case declares");
    assert.deepEqual([...run.expectation.failedChecks].sort(), [...entry.failedChecks].sort(), entry.reference + ": the exact failing set it declares");
    assert.equal(run.expectation.matched, true, entry.reference + ": the reproduction comparison");
  });
}

/**
 * The four representatives: one per mechanism family, resolved through the published
 * index so the parity is measured on documents that really ship.
 */
const REPRESENTATIVES = [
  "workflow-verdict-routing/wayfinder-a552--clean-pass",
  "round-loop-gating/loop--stall",
  "governed-lane-barrier/clean-pass-3",
  "review-loop-budget/bounded-review--control-pass-first-round",
] as const;

test("a representative case per family runs the same on the CLI and in Codemode", async () => {
  const tool = createSimulateWorkflowTool({ env: {}, homeDir: root.homeDir, packageRoot: ROOT });
  for (const catalogId of REPRESENTATIVES) {
    const cli = await runCli({
      argv: ["run", "--catalog-id", catalogId, "--cwd", root.cwd],
      env: {},
      homeDir: root.homeDir,
      runId: PINNED_RUN_ID + "-parity",
      now: PINNED_NOW,
      packageRoot: ROOT,
      io: { write: () => undefined, writeError: () => undefined },
    });
    assert.equal(cli.outcome?.outcomeCategory, "expectation-matched", catalogId + ": " + String(cli.outcome?.message));
    const toolResult = await tool.execute("parity-1", { catalogId, context: { cwd: root.cwd } }, undefined, undefined, undefined);
    const structured = toolResult.structuredContent as { outcomeCategory: string; verdict: string; scenarioIdentity: unknown };
    assert.equal(structured.outcomeCategory, "expectation-matched", catalogId + ": the Codemode surface agrees");
    assert.equal(structured.verdict, cli.outcome?.verdict, catalogId + ": same verdict");
    assert.deepEqual(structured.scenarioIdentity, cli.outcome?.scenarioIdentity, catalogId + ": same identity, byte for byte");
  }
});
