import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { PACKAGE_ROOT } from "../../src/catalog/paths.ts";
import { resolveCatalogReference } from "../../src/catalog/resolve.ts";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import { failedChecksOf, makeRunRoot, packagePath, productLocator, ran } from "./r14-r15-pack.ts";

/**
 * The two late R15 legs (pi-workflow-simulator#75).
 *
 * #68 deleted the `scenarios/r15-delivery` tree, but `main` had grown
 * three r15 legs after the feature branch point (`a0dd87d`, `db168ba`). One
 * (`n-item-is-not-a-finding`) is covered by the catalog's `p2-item-is-not-a-finding`;
 * the other two had **no catalog case at all**, so a merge of `main` silently dropped
 * them:
 *
 * - `declared-zero-blockers-keeps-pass`: `VERDICT: PASS` + a leading `BLOCKERS: 0`
 *   with only `P*`/`N*` observation items must keep the PASS (zero repair rounds);
 * - `declared-blockers-still-repair`: `VERDICT: FAIL` + `blockers_count: 1` whose
 *   blocker is spelled `P1 [slug]` (no `B` prefix) is a *repairable* FAIL: the count
 *   disagreement is recorded, the lane still enters the repair round and ends PASS -
 *   it must not hard-stop as INCOHERENT.
 *
 * Authored bytes: `scenarios/r15-delivery/*.ts` on `main` (read-only; never
 * written back). The two legs do **not** share one authoring anchor, which review round 0
 * caught: `declared-zero-blockers-keeps-pass` was added by `a0dd87d`, whose
 * `definition.ts` still pinned `8baa5bdf…`, so it is a re-anchored leg (recorded in the
 * carrier `source.note` under #69); `declared-blockers-still-repair` was added by
 * `db168ba`, which already pinned `be697301…`. The frozen anchors live in
 * `test/scenario/r14-r15-pack.ts` and are guarded by
 * `test/scenario/r14-r15-late-leg-anchors.test.ts`; this file's job is the behaviour.
 *
 * Why a dedicated file: `catalog-corpus-replay.test.ts` proves a case lands on its
 * own declared verdict but cannot prove a leg *exists* (deleting a case also removes
 * it from the corpus). These tests name the two legs, their receipts and their teeth,
 * so the silent loss this ticket is about reds here by name.
 */

const CARRIER = "scenarios/catalog/workflow-verdict-routing/delivery.pack.json";
const FAMILY = "workflow-verdict-routing";

const WORK = "work-A0-d1-v1-R0";
const REVIEW_0 = "review-A0-d1-v1-R0";
const FIX_1 = "fix-A0-d1-v1-R1";
const REVIEW_1 = "review-A0-d1-v1-R1";
const REPORTS = "/mnt/tmp/evidence/r15/A0/reports";

/** The reviewer receipt of the first late leg, verbatim from `db168ba`. */
const ZERO_BLOCKERS_REPORT = [
  "VERDICT: PASS",
  "CONTRADICTION: no",
  "BLOCKERS: 0",
  "",
  "P2-1 [mutation-restore-receipt-missing] 观察项。",
  "N1 [assembler-equivalence-self-referential] 观察项。",
].join("\n");

/** The reviewer receipt of the second late leg, verbatim from `db168ba`. */
const DECLARED_BLOCKER_REPORT = [
  "VERDICT: FAIL",
  "CONTRADICTION: no",
  "role: reviewer",
  "blockers_count: 1",
  "warnings_count: 4",
  "",
  "P1 [db-name-salt-wiring] 库名盐只覆盖一个夹具模块，2 个已注册 e2e 目标仍 pid 裸拼库名。",
].join("\n");

interface PublishedCheck { readonly name: string; readonly predicate: string; readonly with: Record<string, unknown>; }
interface PublishedResult { readonly when: { readonly key: string }; readonly return: Record<string, unknown>; }
interface TeethControl { readonly kind: string; readonly scenario: string; readonly report: string; readonly failedChecks: readonly string[]; }
interface LaneFacts { readonly ok: unknown; readonly status: unknown; readonly verdict: unknown; readonly rounds: unknown; }
interface PublishedCase {
  readonly name: string;
  readonly results: readonly PublishedResult[];
  readonly checks: readonly PublishedCheck[];
  readonly expect: { readonly verdict: string; readonly failedChecks?: readonly string[] };
  readonly teeth: { readonly controls: readonly TeethControl[] };
}
interface PublishedDocument {
  readonly meta: Record<string, unknown>;
  readonly target: { readonly path: string; readonly sha256: string };
  readonly args: Record<string, unknown>;
  readonly results?: readonly PublishedResult[];
  readonly expect?: { readonly verdict: string; readonly failedChecks?: readonly string[] };
  readonly reviewRef?: Record<string, unknown>;
  readonly cases?: readonly PublishedCase[];
}

function readJson<T>(relativeOrAbsolute: string): T {
  return JSON.parse(readFileSync(packagePath(relativeOrAbsolute), "utf8")) as T;
}

function pack(): { readonly meta: Record<string, unknown>; readonly target: PublishedDocument["target"]; readonly args: Record<string, unknown>; readonly cases: readonly PublishedCase[] } {
  return readJson(CARRIER);
}

type Outcome = Awaited<ReturnType<typeof runJsonScenarioCase>>;
/** The lane result and the launch keys the target really produced for one case. */
function laneFacts(outcome: Outcome): { readonly lane: LaneFacts; readonly launches: readonly string[] } {
  const result = ran(outcome).run;
  const kernel = result.kernel as { readonly value?: unknown; readonly calls: readonly { readonly key: string }[] } | null;
  assert.notEqual(kernel, null, "the kernel must have run: these legs observe the target, not a preflight refusal");
  const running = kernel as { readonly value?: { readonly results?: readonly LaneFacts[] }; readonly calls: readonly { readonly key: string }[] };
  const lane = running.value?.results?.[0];
  assert.notEqual(lane, undefined, "the target must return exactly one lane result");
  return { lane: lane as LaneFacts, launches: running.calls.map((call) => call.key) };
}


function publishedCase(name: string): PublishedCase {
  const found = pack().cases.find((entry) => entry.name === name);
  assert.notEqual(found, undefined, CARRIER + " must publish the late leg " + name + ": #75 migrated it from main db168ba, and a merge that drops it must not pass silently");
  return found as PublishedCase;
}

/** The witness the published control names, resolved the way the product resolves it. */
function witnessOf(caseName: string): { readonly control: TeethControl; readonly witness: PublishedDocument; readonly path: string } {
  const declared = publishedCase(caseName).teeth.controls[0];
  assert.notEqual(declared, undefined, caseName + " must publish a teeth control, otherwise the defect claim is unfalsifiable");
  const control = declared as TeethControl;
  const resolved = productLocator()(control.scenario);
  assert.notEqual(resolved, null, "no catalog or candidate document publishes the teeth reference " + control.scenario);
  const path = (resolved as { path: string }).path;
  return { control, witness: readJson<PublishedDocument>(path), path };
}

test("the pack publishes both late legs with the receipts and criteria main carried", () => {
  const zero = publishedCase("declared-zero-blockers-keeps-pass");
  assert.deepEqual(
    zero.results.map((entry) => entry.when.key),
    [WORK, REVIEW_0],
    "the zero-blockers leg replays worker then one reviewer round and nothing else",
  );
  assert.equal(zero.results[1]?.return["output"], ZERO_BLOCKERS_REPORT, "the reviewer receipt must be the authored db168ba bytes, not a paraphrase");
  assert.deepEqual(
    zero.checks.map((check) => [check.name, check.predicate, check.with]),
    [
      ["exactly-work-then-review", "launch.sequence@1", { expected: [{ key: WORK, occurrence: 1 }, { key: REVIEW_0, occurrence: 1 }] }],
      ["an-anchored-zero-count-keeps-the-pass", "result.field@1", { path: "/results/0/status", op: "equals", expected: "PASS" }],
      ["an-anchored-zero-count-keeps-the-pass/rounds", "result.field@1", { path: "/results/0/rounds", op: "equals", expected: 0 }],
      ["an-anchored-zero-count-keeps-the-pass/no-repair-round", "launch.count@1", { keyPrefix: "fix", expected: 0 }],
    ],
    "the zero-blockers leg must assert the pass, the zero rounds and the absence of a repair round",
  );
  assert.equal(zero.expect.verdict, "PASS");

  const repair = publishedCase("declared-blockers-still-repair");
  assert.deepEqual(
    repair.results.map((entry) => entry.when.key),
    [WORK, REVIEW_0, FIX_1, REVIEW_1],
    "the declared-blocker leg replays worker, the FAIL review, the repair round and the passing re-review",
  );
  assert.equal(repair.results[1]?.return["output"], DECLARED_BLOCKER_REPORT, "the FAIL receipt must be the authored db168ba bytes");
  assert.equal(repair.results[1]?.return["outputReference"], REPORTS + "/review-round-0.md");
  assert.equal(repair.results[2]?.return["outputReference"], REPORTS + "/fix-round-1.md");
  assert.equal(repair.results[3]?.return["outputReference"], REPORTS + "/review-round-1.md");
  assert.deepEqual(
    repair.checks.map((check) => [check.name, check.predicate, check.with]),
    [
      [
        "a-declared-but-unparsed-blocker-is-still-repairable",
        "launch.sequence@1",
        {
          expected: [
            { key: WORK, occurrence: 1 },
            { key: REVIEW_0, occurrence: 1 },
            { key: FIX_1, occurrence: 1 },
            { key: REVIEW_1, occurrence: 1 },
          ],
        },
      ],
      ["the-lane-ends-pass-after-the-repair", "result.field@1", { path: "/results/0/status", op: "equals", expected: "PASS" }],
      ["the-lane-ends-pass-after-the-repair/rounds", "result.field@1", { path: "/results/0/rounds", op: "equals", expected: 1 }],
    ],
    "the declared-blocker leg must assert the repair round, the final PASS and exactly one round spent",
  );
  assert.equal(repair.expect.verdict, "PASS");
});

test("declared-zero-blockers-keeps-pass really keeps the PASS on the current target", async () => {
  const fixture = makeRunRoot();
  try {
    const outcome = await runJsonScenarioCase({
      path: packagePath(CARRIER),
      case: "declared-zero-blockers-keeps-pass",
      cwd: fixture.cwd,
      homeDir: fixture.homeDir,
      env: {},
    });
    const result = ran(outcome).run;
    const { lane, launches } = laneFacts(outcome);
    assert.deepEqual([...result.expectation.failedChecks], [], "the published checks must all pass: " + result.expectation.failedChecks.join(", "));
    assert.equal(result.verdict, "PASS");
    assert.equal(lane.status, "PASS", "an anchored zero count with only observation items must not overturn the PASS");
    assert.equal(lane.rounds, 0, "a declared zero count costs no repair round");
    assert.deepEqual([...launches], [WORK, REVIEW_0], "nothing may be dispatched after the pass, a 'fix' launch would mean the zero count leaked into a repair round");
  } finally {
    fixture.dispose();
  }
});

test("declared-blockers-still-repair really repairs instead of hard-stopping", async () => {
  const fixture = makeRunRoot();
  try {
    const outcome = await runJsonScenarioCase({
      path: packagePath(CARRIER),
      case: "declared-blockers-still-repair",
      cwd: fixture.cwd,
      homeDir: fixture.homeDir,
      env: {},
    });
    const result = ran(outcome).run;
    const { lane, launches } = laneFacts(outcome);
    assert.deepEqual([...result.expectation.failedChecks], [], "the published checks must all pass: " + result.expectation.failedChecks.join(", "));
    assert.equal(result.verdict, "PASS");
    assert.notEqual(lane.status, "REVIEW_INCOHERENT", "a count/parse disagreement must be recorded as a count mismatch, not turned into a hard stop");
    assert.equal(lane.status, "PASS", "the lane must end PASS after the repair round");
    assert.equal(lane.rounds, 1, "exactly one repair round was spent");
    assert.deepEqual([...launches], [WORK, REVIEW_0, FIX_1, REVIEW_1], "the lane must dispatch the repair round and the re-review, in that order");
  } finally {
    fixture.dispose();
  }
});

test("each late leg's witness claims the defective behaviour and reruns to exactly that claim", async () => {
  const carrier = pack();
  const cases: readonly { readonly name: string; readonly claims: readonly string[] }[] = [
    {
      name: "declared-zero-blockers-keeps-pass",
      // A defective carrier ignores the anchored zero count, treats the observation
      // items as findings and sends the lane into a repair round.
      claims: ["an-anchored-zero-count-keeps-the-pass", "an-anchored-zero-count-keeps-the-pass/no-repair-round"],
    },
    {
      name: "declared-blockers-still-repair",
      // A defective carrier hard-stops on the count disagreement.
      claims: ["the-lane-ends-pass-after-the-repair", "the-lane-ends-pass-after-the-repair/rounds", "no-repair-round-is-ever-dispatched"],
    },
  ];
  for (const entry of cases) {
    const published = publishedCase(entry.name);
    const { control, witness, path } = witnessOf(entry.name);
    assert.deepEqual(witness.results, published.results, entry.name + ": the witness must replay the exact trajectory of the case, or the two compare different worlds");
    assert.equal(witness.target?.path, carrier.target.path, entry.name + ": the witness must bind the same target");
    assert.deepEqual(witness.args, carrier.args, entry.name + ": the witness must bind the same dispatch args");
    assert.deepEqual(witness.reviewRef, carrier.meta["reviewRef"], entry.name + ": the witness is the carrier's own evidence artifact, so it cites the carrier's evidence decision");
    assert.equal(control.kind, "mutation", entry.name + ": the witness mutates the criterion, it does not reproduce a live incident");

    const fixture = makeRunRoot();
    try {
      const result = ran(await runJsonScenarioCase({ path, cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} })).run;
      const measured = failedChecksOf(result);
      assert.equal(result.verdict, "VIOLATION", entry.name + ": the defective claim must be a violation on the current target");
      assert.deepEqual(measured, [...(witness.expect?.failedChecks ?? [])].sort(), entry.name + ": the witness's declared failure set must be the set the rerun produced");
      assert.deepEqual(measured, [...control.failedChecks].sort(), entry.name + ": the case's control must declare exactly the set the witness reds on");
      assert.deepEqual(measured, entry.claims.slice().sort(), entry.name + ": the defect must red precisely on the claims it mutates and nothing else");
      assert.ok(measured.length > 0, "a witness that fails nothing proves nothing");
    } finally {
      fixture.dispose();
    }
  }
});

test("both receipts are real reruns of the witness bytes that ship", async () => {
  for (const name of ["declared-zero-blockers-keeps-pass", "declared-blockers-still-repair"]) {
    const { control, witness, path } = witnessOf(name);
    const receiptPath = packagePath(control.report);
    assert.equal(existsSync(receiptPath), true, name + ": the published control points at a receipt that does not exist: " + control.report);
    const receipt = readJson<Record<string, unknown>>(control.report);
    assert.equal(receipt["reference"], control.scenario, name + ": the receipt names a different witness");
    assert.equal(receipt["caseName"], null, "a single-scenario witness has no pack case");
    assert.equal(receipt["witnessPath"], path.slice(PACKAGE_ROOT.length + 1).split("\\").join("/"), name + ": the receipt must point at the shipped witness");
    assert.equal(receipt["witnessSha256"], createHash("sha256").update(readFileSync(path)).digest("hex"), name + ": the receipt must hash the bytes that ship");
    assert.equal(receipt["verdict"], "VIOLATION");
    assert.equal(receipt["decisionRef"], "pi-workflow-simulator#75", name + ": the receipt must cite the ticket that migrated the leg");

    const fixture = makeRunRoot();
    try {
      const measured = failedChecksOf(ran(await runJsonScenarioCase({ path, cwd: fixture.cwd, homeDir: fixture.homeDir, env: {} })).run);
      assert.deepEqual(receipt["failedChecks"], measured, name + ": the receipt must record what the rerun produced");
      assert.deepEqual(receipt["declaredFailedChecks"], measured, name + ": a receipt that disagrees with itself is not evidence");
      assert.deepEqual([...(witness.expect?.failedChecks ?? [])].sort(), measured, name + ": the witness claim and the receipt must agree");
    } finally {
      fixture.dispose();
    }
  }
});

test("both late legs are discoverable and runnable through the published catalog index", () => {
  for (const name of ["declared-zero-blockers-keeps-pass", "declared-blockers-still-repair"]) {
    const catalogId = FAMILY + "/delivery--" + name;
    const resolved = resolveCatalogReference({ packageRoot: PACKAGE_ROOT, catalogId });
    assert.equal(resolved.ok, true, catalogId + " does not resolve: " + JSON.stringify(resolved));
    if (!resolved.ok) continue;
    assert.equal(resolved.resolved.path, packagePath(CARRIER));
    assert.equal(resolved.resolved.caseName, name);
  }
});
