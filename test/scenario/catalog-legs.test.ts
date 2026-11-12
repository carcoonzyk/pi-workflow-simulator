/**
 * R1-R8 migration guard (ticket #63; review round 0 blockers B4/B5).
 *
 * Three claims, all measured against the **published** bytes rather than a
 * fixture the test writes for itself:
 *
 * 1. **parity** - every migrated catalog case reproduces the recorded legacy
 *    TypeScript result: `docs/evidence/C/legs-r1-r8.json` is the differential
 *    ledger produced from a real two-sided run, and the JSON side must still
 *    answer the same verdict and the same failure set (mapped back to the TS
 *    names through the documented `<ts name>[/<aspect>]` decomposition);
 * 2. **teeth reachability** - every published teeth control resolves to a
 *    witness the product locator can find, its `report` pointer names a receipt
 *    that exists on disk, and that receipt is the receipt of *this* witness
 *    (reference, path, sha, verdict and failure set); a dangling pointer cannot
 *    hide behind the fact that `src/lifecycle/teeth.ts` never stats `report`;
 * 3. **teeth rerun** - `checkTeeth` runs over the teeth controls parsed out of
 *    the published documents (never a hand-written copy of them), so the evidence
 *    under test is the evidence that ships.
 *
 * The R5 reversal (probe 5) keeps its own assertion at the bottom: the admitted
 * lifecycle predicates must turn the broken premise into a VIOLATION with exactly
 * the three original failure names.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogDocuments } from "../../src/catalog/documents.ts";
import { checkTeeth } from "../../src/lifecycle/teeth.ts";
import { createLocator, scanCandidates, scanCatalog } from "../../src/lifecycle/locator.ts";
import type { DocumentTeeth } from "../../src/lifecycle/types.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import { renderAgentFile } from "../agents/fixtures.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCENARIOS = join(ROOT, "scenarios");
const CATALOG_ROOT = join(SCENARIOS, "catalog");
const CANDIDATES_ROOT = join(SCENARIOS, "candidates");
const LEDGER = join(ROOT, "docs/evidence/C/legs-r1-r8.json");

interface LedgerRow {
  readonly leg: string;
  readonly doc: string;
  readonly case: string | null;
  readonly ts: { readonly verdict: string; readonly failedChecks: readonly string[] };
  readonly json: { readonly verdict: string; readonly failedChecks: readonly string[]; readonly execution: string };
  /** The authored check names, in authored order: the assertion census. */
  readonly checks: readonly string[];
}

/** A project root every run shares: its own agents and home, with an explicit empty env. */
function makeRoot(): { readonly cwd: string; readonly homeDir: string; dispose(): void } {
  const root = mkdtempSync("/mnt/tmp/pws-catalog-legs-");
  const cwd = join(root, "work", "project");
  const homeDir = join(root, "home");
  mkdirSync(join(cwd, ".pi", "agents"), { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  for (const name of ["worker", "reviewer", "oracle", "merger", "delegate"]) {
    writeFileSync(
      join(cwd, ".pi", "agents", name + ".md"),
      renderAgentFile([["name", name], ["description", name + " role for the catalog rerun."]]),
    );
  }
  return { cwd, homeDir, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** The JSON check-name convention: the TS name itself, or "<ts name>/<aspect>". */
function tsNameOf(jsonName: string): string {
  return jsonName.split("/")[0] as string;
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const ledger = JSON.parse(readFileSync(LEDGER, "utf8")) as { readonly rows: readonly LedgerRow[] };

test("every migrated catalog case reproduces the recorded legacy result", async () => {
  const root = makeRoot();
  try {
    for (const row of ledger.rows) {
      const outcome = await runJsonScenarioCase({
        path: join(ROOT, row.doc),
        ...(row.case === null ? {} : { case: row.case }),
        cwd: root.cwd,
        homeDir: root.homeDir,
        env: {},
      });
      if (outcome.status !== "ran") assert.fail(row.doc + " " + String(row.case) + " did not run: " + outcome.status);
      const run = outcome.result.run;
      const label = row.doc + " / " + String(row.case);
      assert.equal(run.verdict, row.json.verdict, label + ": the verdict must stay what the ledger recorded");
      assert.deepEqual(
        [...run.expectation.failedChecks].sort(),
        [...row.json.failedChecks].sort(),
        label + ": the failure set must stay exactly what the ledger recorded",
      );
      const mapped = [...new Set(run.expectation.failedChecks.map(tsNameOf))].sort();
      assert.deepEqual(mapped, [...row.ts.failedChecks].sort(), label + ": the mapped set must be the legacy TypeScript leg's own set");
    }
  } finally {
    root.dispose();
  }
});

/**
 * No silent assertion loss: the ledger pins the authored check names of every
 * migrated case, so deleting an assertion reds here even when the case still
 * passes (a dropped *passing* sub-read would otherwise be invisible to the
 * verdict/failure-set comparison).
 */
test("every migrated case still carries exactly the assertions the ledger pinned", () => {
  for (const row of ledger.rows) {
    const doc = JSON.parse(readFileSync(join(ROOT, row.doc), "utf8")) as Record<string, unknown>;
    const holder =
      row.case === null
        ? doc
        : ((doc["cases"] as Record<string, unknown>[]).find((entry) => entry["name"] === row.case) as Record<string, unknown>);
    const names = (holder["checks"] as { name: string }[]).map((check) => check.name);
    assert.deepEqual(names, [...row.checks], row.doc + " / " + String(row.case) + ": the authored assertion set moved");
  }
});

test("every published teeth pointer names a receipt of its own witness", () => {
  const documents = catalogDocuments(CATALOG_ROOT);
  assert.ok(documents.length > 0, "the catalog must publish documents");
  let controls = 0;
  for (const document of documents) {
    const doc = JSON.parse(readFileSync(document, "utf8")) as Record<string, unknown>;
    const blocks: Record<string, unknown>[] = [];
    if (doc["teeth"] !== undefined) blocks.push(doc["teeth"] as Record<string, unknown>);
    for (const entry of (doc["cases"] as Record<string, unknown>[] | undefined) ?? []) {
      if (entry["teeth"] !== undefined) blocks.push(entry["teeth"] as Record<string, unknown>);
    }
    for (const block of blocks) {
      for (const control of block["controls"] as Record<string, unknown>[]) {
        controls += 1;
        const reportRel = control["report"] as string;
        const reportAbs = join(ROOT, reportRel);
        assert.equal(existsSync(reportAbs), true, relative(ROOT, document) + " publishes a report pointer that does not exist: " + reportRel);
        const receipt = JSON.parse(readFileSync(reportAbs, "utf8")) as Record<string, unknown>;
        assert.equal(receipt["reference"], control["scenario"], reportRel + " is a receipt of a different witness");
        assert.deepEqual(
          receipt["failedChecks"],
          [...(control["failedChecks"] as string[])].sort(),
          reportRel + " records a different failure set than the control declares",
        );
        assert.deepEqual(receipt["declaredFailedChecks"], receipt["failedChecks"], reportRel + " disagrees with itself");
        const witnessAbs = join(ROOT, receipt["witnessPath"] as string);
        assert.equal(existsSync(witnessAbs), true, reportRel + " names a witness path that does not exist");
        assert.equal(receipt["witnessSha256"], sha256(readFileSync(witnessAbs)), reportRel + " was not hashed from the current witness bytes");
      }
    }
  }
  assert.ok(controls > 0, "the catalog must publish teeth controls");
});

test("the product's own teeth gate reruns the published controls", async () => {
  const scanned = scanCatalog({ packageRoot: ROOT, candidatesRoot: CANDIDATES_ROOT, catalogRoot: CATALOG_ROOT });
  if (!scanned.ok) assert.fail("catalog scan refused: " + scanned.refusal.code + " " + scanned.refusal.message);
  const candidates = scanCandidates({ packageRoot: ROOT, candidatesRoot: CANDIDATES_ROOT, catalogRoot: CATALOG_ROOT });
  if (!candidates.ok) assert.fail("candidate scan refused: " + candidates.refusal.code + " " + candidates.refusal.message);
  const locate = createLocator([...scanned.value, ...candidates.value]);

  // One DocumentTeeth per published document-or-case: a pack carries its controls
  // inside each case, a single scenario at the root.
  const teeth: DocumentTeeth[] = [];
  for (const document of catalogDocuments(CATALOG_ROOT)) {
    const doc = JSON.parse(readFileSync(document, "utf8")) as Record<string, unknown>;
    const root = doc["teeth"] as { controls?: readonly unknown[] } | undefined;
    if (root?.controls !== undefined) teeth.push({ caseName: null, teeth: root } as unknown as DocumentTeeth);
    for (const entry of (doc["cases"] as Record<string, unknown>[] | undefined) ?? []) {
      const block = entry["teeth"] as { controls?: readonly unknown[] } | undefined;
      if (block?.controls !== undefined) teeth.push({ caseName: entry["name"] as string, teeth: block } as unknown as DocumentTeeth);
    }
  }
  const nonEmpty = teeth.filter((entry) => entry.teeth.controls.length > 0);
  assert.ok(nonEmpty.length >= 20, "the catalog must publish controls for every carrier, saw " + String(nonEmpty.length));
  const root = makeRoot();
  try {
    const gate = await checkTeeth({
      teeth: nonEmpty,
      locate,
      run: async (target: { path: string; caseName: string | null }) => {
        const outcome = await runJsonScenarioCase({
          path: target.path,
          ...(target.caseName === null ? {} : { case: target.caseName }),
          cwd: root.cwd,
          homeDir: root.homeDir,
          env: {},
        });
        if (outcome.status !== "ran") {
          return { ok: false as const, refusal: { code: "teeth-run-failed" as const, message: "the rerun refused to start: " + outcome.status, path: target.path } };
        }
        return { ok: true as const, verdict: outcome.result.run.verdict, failedChecks: outcome.result.run.expectation.failedChecks };
      },
    });
    assert.equal(gate.ok, true, gate.ok ? "" : JSON.stringify(gate.refusal));
    if (gate.ok) assert.ok(gate.value.length > 0, "the gate must rerun at least one control");
  } finally {
    root.dispose();
  }
});

test("probe 5 reversed: the broken premise is a VIOLATION with exactly the original three failures", async () => {
  const root = makeRoot();
  try {
    const outcome = await runJsonScenarioCase({
      path: join(CATALOG_ROOT, "interrupted-run-ledger/witnesses/witness-broken-premise.scenario.json"),
      cwd: root.cwd,
      homeDir: root.homeDir,
      env: {},
    });
    if (outcome.status !== "ran") assert.fail("the reversal witness did not run: " + outcome.status);
    const run = outcome.result.run;
    assert.equal(run.execution.outcome, "completed", "the mutation only settles the interrupted lane; the run still completes");
    assert.equal(run.verdict, "VIOLATION", "a settled-and-pending trace is not a passing run");
    assert.deepEqual(
      [...run.expectation.failedChecks].sort(),
      ["interrupted-lane-stays-pending", "interrupted-run-does-not-report-success", "settled-and-pending-work-coexist"],
      "exactly the three original failures, with no extra name and none missing",
    );
  } finally {
    root.dispose();
  }
});
