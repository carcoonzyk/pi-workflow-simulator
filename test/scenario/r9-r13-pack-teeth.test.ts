/**
 * R9-R13 teeth controls (lane C3, pi-workflow-simulator#67).
 *
 * A carrier whose checks can only ever pass proves nothing, so every carrier publishes at
 * least one control that points at a published mutation witness and at a receipt of a real
 * rerun. Three claims are measured here, none of them by reading prose:
 *
 * 1. **the receipt is a real run** - the pointer names a file that exists, its `reference`
 *    is the control's own witness, its verdict is VIOLATION and its failure set is the
 *    declared one; a receipt whose bytes changed under it is caught by the witness digest;
 * 2. **the witness is published, not a draft** - the product's own locator must resolve the
 *    reference to a document under `scenarios/catalog/`, never under `drafts/`/`candidates/`
 *    (a draft does not ship, so a control pointing there would be untestable after release);
 * 3. **the rerun reproduces it** - the witness is run again here, and the observed failure
 *    set must be exactly the declared one. A stale receipt cannot stand in for a rerun.
 *
 * The mutation is deliberately trace-preserving: it changes the content a check reads, never
 * the number of launches, so a red is the assertion firing rather than a runner fault
 * (`unknown-call`/`unconsumed-entry` would make the verdict SIMULATION_ERROR, not VIOLATION).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import {
  LEG_ROWS,
  ROOT,
  makeRunRoot,
  packagePath,
  ran,
  teethControlOf,
  witnessTarget,
} from "./r9-r13-pack.ts";

const root = makeRunRoot();

test.after(() => {
  root.dispose();
});

interface Receipt {
  readonly reference: string;
  readonly caseName: string | null;
  readonly carrier: string;
  readonly witnessPath: string;
  readonly witnessSha256: string;
  readonly verdict: string;
  readonly failedChecks: readonly string[];
  readonly declaredFailedChecks: readonly string[];
}

test("every receipt on disk belongs to the control that names it, and records a VIOLATION", () => {
  const witnesses = new Set<string>();
  const receipts = new Set<string>();
  for (const row of LEG_ROWS) {
    const control = teethControlOf(row);
    const receiptPath = packagePath(control.report);
    const receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as Receipt;
    const label = row.carrier + "/" + String(row.caseName);

    assert.equal(control.kind, "mutation", label + ": the control must be a mutation, not a defect replay of another carrier");
    assert.equal(receipt.reference, control.scenario, label + ": the receipt names a different witness");
    assert.equal(receipt.carrier, row.carrier, label + ": the receipt belongs to a different carrier");
    assert.equal(receipt.caseName, row.caseName, label + ": the receipt covers a different case");
    assert.equal(receipt.verdict, "VIOLATION", label + ": a teeth receipt must record a violation");
    assert.deepEqual([...receipt.failedChecks].sort(), [...control.failedChecks].sort(), label + ": the receipt's failure set is not the declared one");
    assert.deepEqual([...receipt.declaredFailedChecks].sort(), [...receipt.failedChecks].sort(), label + ": declared and measured failed checks must be the same set");

    const witness = witnessTarget(row);
    assert.equal(packagePath(receipt.witnessPath), witness.path, label + ": the receipt must name the document the control resolves to");
    assert.equal(sha256Bytes(readFileSync(witness.path)), receipt.witnessSha256, label + ": the witness bytes moved after the receipt was written");

    witnesses.add(witness.path);
    receipts.add(receiptPath);
  }
  assert.equal(witnesses.size, 25, "one witness per leg: a shared witness would let one case vouch for another");
  assert.equal(receipts.size, 25, "one receipt per leg");
});

test("every witness is a published catalog document, never a draft or a candidate", () => {
  const catalogRoot = join(ROOT, "scenarios", "catalog");
  for (const row of LEG_ROWS) {
    const witness = witnessTarget(row);
    const relativePath = relative(ROOT, witness.path).split(sep).join("/");
    assert.equal(relativePath.startsWith("scenarios/catalog/"), true, witness.path + " is not published");
    assert.equal(witness.path.startsWith(catalogRoot + sep), true, witness.path + " resolves outside the published catalog");
    assert.equal(relativePath.includes("/witnesses/"), true, relativePath + " must live under the carrier family's witnesses/ directory");
    assert.equal(witness.caseName, null, "a witness is a single-scenario document");
  }
});

for (const row of LEG_ROWS) {
  test(`the witness reruns to exactly the declared failure set: ${row.carrier}/${String(row.caseName)}`, async () => {
    const control = teethControlOf(row);
    const witness = witnessTarget(row);
    const outcome = await runJsonScenarioCase({ path: witness.path, cwd: root.cwd, homeDir: root.homeDir, env: {} });
    const run = ran(outcome).run;
    assert.equal(run.execution.outcome, "completed", "a mutation witness must still complete; a fault would not be a violation");
    assert.equal(run.verdict, "VIOLATION", "the mutated witness must violate the carrier's own checks");
    assert.deepEqual([...run.checks.filter((check) => check.status !== "passed").map((check) => check.name)].sort(), [...control.failedChecks].sort(), "the rerun's red set must be the declared one");
    assert.equal(run.expectation.matched, true, "the witness must declare what it really does");
  });
}

test("no carrier relies on an absolute path in a published pointer", () => {
  for (const row of LEG_ROWS) {
    const control = teethControlOf(row);
    assert.equal(control.report.startsWith("/"), false, row.carrier + ": an absolute receipt pointer would not survive a different checkout");
    assert.equal(control.report.includes("\\"), false, row.carrier + ": published pointers are POSIX");
  }
});
