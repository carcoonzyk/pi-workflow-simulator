import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { PACKAGE_ROOT } from "../../src/catalog/paths.ts";
import { resolveCatalogReference } from "../../src/catalog/resolve.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import { ALL_LEGS, failedChecksOf, makeRunRoot, packagePath, productLocator, ran, teethControlOf } from "./r14-r15-pack.ts";
import { PINNED_AETHER_SHA256, carrierProvenance } from "./r14-r15-pack-provenance.ts";
import { LATE_R14_LEGS, type LateR14Leg } from "./late-r14-legs.ts";

/**
 * The two late R14 legs (pi-workflow-simulator#76).
 *
 * #68 deleted `scenarios/r14-wayfinder-loop`, but `main` had grown two more r14 legs on
 * top of the five C0 froze (#71): `a559-clean-pass` and `a563-clean-pass`. They were the
 * last authored assets on `main` with no catalog case, so a merge of `main` would have
 * dropped their criteria silently - the class of defect this file exists to make loud:
 *
 * - the carriers must publish the authored `ARGS`, `results` and assertion set verbatim
 *   (`late-r14-legs.ts` is the frozen statement of the `17b8cd0` module);
 * - each case must really end PASS with zero repair rounds on the current target;
 * - each witness must claim the defective behaviour and rerun to exactly that claim;
 * - each receipt must be a real rerun of the witness bytes that ship;
 * - every leg must be reachable through the published catalog index;
 * - and the migration census must carry both legs, so `r14-r15-pack-teeth.test.ts` reruns
 *   their witnesses and a dropped census row names the leg instead of shrinking the set.
 *
 * `catalog-corpus-replay.test.ts` proves a published case lands on its own declared
 * verdict, but it cannot prove a leg *exists*: deleting a case also removes it from the
 * corpus. These tests name the two legs, so the silent loss reds here by name.
 */

/** The mutation matcher the witnesses append to the brief check. */
const MUTATION_NEEDLE = "MUTATION-NOT-IN-BRIEF";

interface PublishedCheck {
  readonly name: string;
  readonly predicate: string;
  readonly with: Record<string, unknown>;
}
interface PublishedResult {
  readonly when: { readonly key: string };
  readonly return: Record<string, unknown>;
}
interface TeethControl {
  readonly kind: string;
  readonly scenario: string;
  readonly report: string;
  readonly failedChecks: readonly string[];
}
interface PublishedDocument {
  readonly meta: Record<string, unknown>;
  readonly source: { readonly issues?: readonly string[]; readonly note?: string };
  readonly reviewRef: Record<string, unknown>;
  readonly target: { readonly path: string; readonly sha256: string };
  readonly args: Record<string, unknown>;
  readonly results: readonly PublishedResult[];
  readonly checks: readonly PublishedCheck[];
  readonly expect: { readonly verdict: string; readonly failedChecks?: readonly string[] };
  readonly teeth: { readonly controls: readonly TeethControl[] };
}

function readJson<T>(relativeOrAbsolute: string): T {
  return JSON.parse(readFileSync(packagePath(relativeOrAbsolute), "utf8")) as T;
}

/** The carrier document, with the ticket's own failure message when it is not published. */
function carrierOf(leg: LateR14Leg): PublishedDocument {
  const path = packagePath(leg.document);
  assert.ok(
    existsSync(path),
    leg.carrier + " must be a published carrier: #76 migrated " + leg.tsSource + " after #68 deleted the module tree, and a merge that drops it must not pass silently",
  );
  return readJson<PublishedDocument>(leg.document);
}

/** The census row for a late leg; a missing row would silently unguarded the witness rerun. */
function censusedLeg(leg: LateR14Leg) {
  const rows = ALL_LEGS.filter((entry) => entry.carrier === leg.carrier);
  assert.deepEqual(
    rows.map((entry) => [entry.carrier, entry.caseName, entry.isPack, entry.authoredAt]),
    [[leg.carrier, leg.carrier, false, "pinned"]],
    leg.carrier + ": the migration census must carry the single-scenario leg #76 added, authored at the pinned digest",
  );
  return rows[0] as (typeof ALL_LEGS)[number];
}

/** The published witness, resolved the way the product resolves a teeth control. */
function witnessOf(leg: LateR14Leg): { readonly control: TeethControl; readonly witness: PublishedDocument; readonly path: string } {
  const control = carrierOf(leg).teeth.controls[0];
  assert.notEqual(control, undefined, leg.carrier + " must publish a teeth control, otherwise the defect claim is unfalsifiable");
  const declared = control as TeethControl;
  const resolved = productLocator()(declared.scenario);
  assert.notEqual(resolved, null, "no catalog or candidate document publishes the teeth reference " + declared.scenario);
  const path = (resolved as { path: string }).path;
  return { control: declared, witness: readJson<PublishedDocument>(path), path };
}

/** The lane result and the launch keys the target really produced for one document. */
function laneFacts(outcome: Awaited<ReturnType<typeof runJsonScenarioCase>>) {
  const result = ran(outcome).run;
  const kernel = result.kernel as
    | {
        readonly value?: { readonly results?: readonly Record<string, unknown>[] };
        readonly calls: readonly { readonly key: string; readonly params: Record<string, unknown> }[];
      }
    | null;
  assert.notEqual(kernel, null, "the kernel must have run: these legs observe the target, not a preflight refusal");
  const running = kernel as {
    readonly value?: { readonly results?: readonly Record<string, unknown>[] };
    readonly calls: readonly { readonly key: string; readonly params: Record<string, unknown> }[];
  };
  const lane = running.value?.results?.[0];
  assert.notEqual(lane, undefined, "the target must return exactly one lane result");
  return { run: result, lane: lane as Record<string, unknown>, calls: running.calls };
}

test("the family publishes both late R14 legs with the authored args, results and assertion mapping", () => {
  for (const leg of LATE_R14_LEGS) {
    const document = carrierOf(leg);
    assert.equal(document.meta["family"], "workflow-verdict-routing", leg.carrier + ": the leg belongs to the verdict-routing family (#30-#34)");
    assert.equal(document.meta["name"], leg.carrier, leg.carrier + ": the carrier name is the document's own meta.name");
    assert.deepEqual(document.target, { path: "scenarios/catalog/workflow-verdict-routing/targets/wayfinder-loop.js", sha256: PINNED_AETHER_SHA256 }, leg.carrier + ": target bytes may not move (#76: the target is unchanged)");
    assert.deepEqual(document.args, leg.args, leg.carrier + ": the published args must be the authored ARGS literal, verbatim");
    assert.deepEqual(document.results, leg.results, leg.carrier + ": the published results must be the authored results table, verbatim");
    assert.deepEqual(document.checks, leg.checks, leg.carrier + ": the published checks must be the mapped assertions, in authored order");
    assert.deepEqual(document.expect, { verdict: "PASS" }, leg.carrier + ": a clean-pass leg must declare PASS with no failed check");

    // Assertion census, both directions: every authored assertion has a published check with
    // the same base name (a compound assertion is split with "/<aspect>"), and the carrier
    // invents no check the module never asserted.
    const bases = [...new Set(document.checks.map((check) => check.name.split("/")[0] as string))].sort();
    assert.deepEqual(bases, [...leg.tsAssertions].sort(), leg.carrier + ": the JSON check set and the authored assertion set must be the same set");
    assert.equal(new Set(document.checks.map((check) => check.name)).size, document.checks.length, leg.carrier + ": a check name may appear once");

    // The provenance record is where the authoring anchor is machine-readable; a leg that
    // was authored at the pinned digest must say so, with the adding commit as evidence.
    const provenance = carrierProvenance(censusedLeg(leg));
    assert.equal(provenance.authoring.recordedBy, "pinned", leg.carrier + ": 17b8cd0 already pinned the shipped digest, so the leg is authored at that digest");
    assert.equal(provenance.authoring.sha256, PINNED_AETHER_SHA256, leg.carrier + ": the authoring digest is the pinned digest (no re-anchor)");
    assert.equal(provenance.authoring.recoverable, true, leg.carrier + ": the authoring bytes are the pinned bytes, so they are recoverable");
    assert.match(provenance.authoring.evidence, /17b8cd0:scenarios\/r14-wayfinder-loop\//u, leg.carrier + ": the evidence must name the adding commit and the retired module path");
    assert.ok(provenance.authoring.evidence.includes(leg.tsSource.slice("main ".length)), leg.carrier + ": the evidence must name exactly " + leg.tsSource);
    assert.equal(provenance.decision.issue, document.reviewRef["issue"], leg.carrier + ": reviewRef must be the decision the provenance cites");
    assert.equal(provenance.decision.comment, document.reviewRef["comment"], leg.carrier + ": reviewRef must name the decision comment");
    assert.equal(document.source.note?.includes(leg.tsSource), true, leg.carrier + ": the source note must record where the authored bytes came from (" + leg.tsSource + ")");
    assert.equal(teethControlOf(censusedLeg(leg)).scenario.startsWith("workflow-verdict-routing/" + leg.carrier + "-mut-"), true, leg.carrier + ": the census row resolves the carrier's own witness");
  }
});

test("each late R14 leg really ends PASS with zero repair rounds on the current target", async () => {
  for (const leg of LATE_R14_LEGS) {
    const fixture = makeRunRoot();
    try {
      const outcome = await runJsonScenarioCase({ path: packagePath(leg.document), cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} });
      const { run, lane, calls } = laneFacts(outcome);
      assert.deepEqual([...run.expectation.failedChecks], [], leg.carrier + ": the published checks must all pass: " + run.expectation.failedChecks.join(", "));
      assert.equal(run.verdict, "PASS");
      assert.equal(lane["status"], "PASS", leg.carrier + ": the lane must end PASS, saw " + String(lane["status"]));
      assert.equal(lane["rounds"], 0, leg.carrier + ": a first-round PASS must not spend a repair round");
      assert.deepEqual(calls.map((call) => call.key), [leg.workKey, leg.reviewKey], leg.carrier + ": the lane dispatches the worker and then exactly one reviewer round");
    } finally {
      fixture.dispose();
    }
  }
});

test("each witness extends one brief matcher the dispatched task cannot carry, and reds on exactly that check", async () => {
  for (const leg of LATE_R14_LEGS) {
    const published = carrierOf(leg);
    const { control, witness } = witnessOf(leg);
    assert.deepEqual(witness.results, published.results, leg.carrier + ": the witness must replay the exact trajectory of the case, or the two compare different worlds");
    assert.deepEqual(witness.args, published.args, leg.carrier + ": the witness must bind the same dispatch args");
    assert.deepEqual(witness.target, published.target, leg.carrier + ": the witness must bind the same target");
    assert.deepEqual(witness.reviewRef, published.reviewRef, leg.carrier + ": the witness is the carrier's own evidence artifact, so it cites the carrier's evidence decision");
    assert.equal(control.kind, "mutation", leg.carrier + ": the witness mutates the criterion, it does not reproduce a live incident");

    const publishedBrief = published.checks.find((check) => check.name === leg.briefCheck);
    const witnessBrief = witness.checks.find((check) => check.name === leg.briefCheck);
    assert.notEqual(publishedBrief, undefined, leg.carrier + ": the carrier must publish the brief check " + leg.briefCheck);
    assert.notEqual(witnessBrief, undefined, leg.carrier + ": the witness must publish the mutated brief check");
    const publishedNeedles = (publishedBrief as PublishedCheck).with["contains"] as readonly string[];
    const witnessNeedles = (witnessBrief as PublishedCheck).with["contains"] as readonly string[];
    assert.deepEqual(witnessNeedles.slice(0, publishedNeedles.length), publishedNeedles, leg.carrier + ": the witness may only add matchers to the brief check");
    assert.deepEqual(witnessNeedles.slice(publishedNeedles.length), [MUTATION_NEEDLE], leg.carrier + ": the witness adds exactly one matcher");

    const fixture = makeRunRoot();
    try {
      // The added matcher must be absent from the task the target really dispatches: an
      // appended needle that the brief already contains would mutate nothing.
      const caseRun = laneFacts(await runJsonScenarioCase({ path: packagePath(leg.document), cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} }));
      const workerTask = String(caseRun.calls[0]?.params["task"]);
      assert.equal(workerTask.includes(MUTATION_NEEDLE), false, leg.carrier + ": the mutation matcher must not already be part of the dispatched brief");
      for (const needle of publishedNeedles) assert.equal(workerTask.includes(needle), true, leg.carrier + ": the brief must carry " + JSON.stringify(needle));

      const mutated = laneFacts(await runJsonScenarioCase({ path: witnessOf(leg).path, cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} }));
      const measured = failedChecksOf(mutated.run);
      assert.equal(mutated.run.verdict, "VIOLATION", leg.carrier + ": the defective claim must be a violation on the current target");
      assert.deepEqual(measured, [...(witness.expect.failedChecks ?? [])].sort(), leg.carrier + ": the witness's declared failure set must be the set the rerun produced");
      assert.deepEqual(measured, [...control.failedChecks].sort(), leg.carrier + ": the case's control must declare exactly the set the witness reds on");
      assert.deepEqual(measured, [leg.briefCheck], leg.carrier + ": the defect must red precisely on the mutated assertion and nothing else");
      assert.equal(mutated.lane["status"], "PASS", leg.carrier + ": the mutation is a criterion defect, not a broken trajectory");
      assert.deepEqual(mutated.calls.map((call) => call.key), [leg.workKey, leg.reviewKey], leg.carrier + ": the witness must keep the same launch sequence");
    } finally {
      fixture.dispose();
    }
  }
});

test("both receipts are real reruns of the witness bytes that ship", () => {
  for (const leg of LATE_R14_LEGS) {
    const { control, witness, path } = witnessOf(leg);
    const receiptPath = packagePath(control.report);
    assert.equal(existsSync(receiptPath), true, leg.carrier + ": the published control points at a receipt that does not exist: " + control.report);
    const receipt = readJson<Record<string, unknown>>(control.report);
    assert.equal(receipt["reference"], control.scenario, leg.carrier + ": the receipt names a different witness");
    assert.equal(receipt["caseName"], null, leg.carrier + ": a single-scenario witness has no pack case");
    assert.equal(receipt["witnessPath"], path.slice(PACKAGE_ROOT.length + 1).split("\\").join("/"), leg.carrier + ": the receipt must point at the shipped witness");
    assert.equal(receipt["witnessSha256"], createHash("sha256").update(readFileSync(path)).digest("hex"), leg.carrier + ": the receipt must hash the bytes that ship");
    assert.equal(receipt["verdict"], "VIOLATION", leg.carrier + ": a receipt for a passing witness would prove nothing");
    assert.deepEqual(receipt["failedChecks"], [...control.failedChecks].sort(), leg.carrier + ": the receipt and the declared set disagree");
    assert.deepEqual(receipt["declaredFailedChecks"], receipt["failedChecks"], leg.carrier + ": a receipt that disagrees with itself is not evidence");
    assert.deepEqual([...(witness.expect.failedChecks ?? [])].sort(), receipt["failedChecks"], leg.carrier + ": the witness claim and the receipt must agree");
    assert.equal(receipt["decisionRef"], "pi-workflow-simulator#76", leg.carrier + ": the receipt must cite the ticket that migrated the leg");
  }
});

test("both late R14 legs are discoverable and runnable through the published catalog index", () => {
  for (const leg of LATE_R14_LEGS) {
    const catalogId = "workflow-verdict-routing/" + leg.carrier;
    const resolved = resolveCatalogReference({ packageRoot: PACKAGE_ROOT, catalogId });
    assert.equal(resolved.ok, true, catalogId + " does not resolve: " + JSON.stringify(resolved));
    if (!resolved.ok) continue;
    assert.equal(resolved.resolved.path, packagePath(leg.document));
    assert.equal(resolved.resolved.caseName, null, catalogId + ": a single-scenario carrier is selected without a case");
    assert.equal(censusedLeg(leg).isPack, false);
  }
});
