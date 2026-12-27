/**
 * Family fact identity over the published catalog (ticket #63, review round 2 blocker
 * B1 item 2).
 *
 * The legacy TypeScript legs were built from *shared constants*: one `args`, one
 * result table, one `checks` object per incident family, with each leg supplying
 * only its own target and expectation. That is what made "the defect red is the
 * mechanism, not a different scenario" checkable at all. The tests that asserted it
 * were retired with the modules; the invariant itself is still the reason a reviewer
 * may compare two legs, so it has to be asserted on the published documents.
 *
 * The claim per family, read from `scenarios/catalog/**` only:
 *
 * - the legs of one group share `args`, the result table and the check-name list;
 * - they differ in `target` and in `expect` (and, where the mechanism demands it,
 *   in the documented continuation entries - each such difference is named below);
 * - a per-leg fact that appears twice (the R6 declaration sits in two checks) is one
 *   identical value, not two copies that can drift.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CATALOG = join(ROOT, "scenarios", "catalog");

interface Leg {
  /** `<document>` or `<document>::<case>`, for assertion messages. */
  readonly name: string;
  readonly document: string;
  readonly target: { readonly path: string; readonly sha256: string };
  readonly args: Record<string, unknown>;
  readonly results: readonly { readonly when: { readonly key: string } }[];
  readonly checks: readonly { readonly name: string; readonly predicate: string; readonly with?: unknown }[];
  readonly controls: readonly unknown[];
  readonly expect: { readonly verdict: string; readonly failedChecks?: readonly string[] };
}

/** The documents a family publishes as carriers: witnesses are exhibits, not legs. */
function carriers(family: string): readonly string[] {
  return readdirSync(join(CATALOG, family))
    .filter((entry) => entry.endsWith(".scenario.json") || entry.endsWith(".pack.json"))
    .sort()
    .map((entry) => "scenarios/catalog/" + family + "/" + entry);
}

function readLegs(family: string): readonly Leg[] {
  const legs: Leg[] = [];
  for (const document of carriers(family)) {
    const doc = JSON.parse(readFileSync(join(ROOT, document), "utf8")) as Record<string, unknown>;
    const cases = (doc["cases"] as Record<string, unknown>[] | undefined) ?? [];
    if (cases.length === 0) {
      legs.push(build(document, document, doc, doc));
      continue;
    }
    for (const entry of cases) legs.push(build(document + "::" + String(entry["name"]), document, doc, entry));
  }
  assert.ok(legs.length > 0, family + " publishes no carrier leg");
  return legs;
}

/** A pack case inherits the document's args/target unless it overrides them. */
function build(name: string, document: string, doc: Record<string, unknown>, holder: Record<string, unknown>): Leg {
  return {
    name,
    document,
    target: (holder["target"] ?? doc["target"]) as Leg["target"],
    args: { ...((doc["args"] as Record<string, unknown> | undefined) ?? {}), ...((holder["args"] as Record<string, unknown> | undefined) ?? {}) },
    results: (holder["results"] ?? doc["results"]) as Leg["results"],
    checks: (holder["checks"] ?? doc["checks"]) as Leg["checks"],
    controls: (holder["controls"] ?? doc["controls"] ?? []) as readonly unknown[],
    expect: holder["expect"] as Leg["expect"],
  };
}

function names(leg: Leg): readonly string[] {
  return leg.checks.map((check) => check.name);
}

/** The authored assertion family of a check name: `<name>[/<aspect>]` decomposition. */
function familiesOf(leg: Leg): readonly string[] {
  return [...new Set(names(leg).map((name) => name.split("/")[0] as string))];
}

/** The top-level failure names an expectation declares, de-duplicated from its aspects. */
function failedFamilies(leg: Leg): readonly string[] {
  return [...new Set((leg.expect.failedChecks ?? []).map((name) => name.split("/")[0] as string))].sort();
}

function keysOf(leg: Leg): readonly string[] {
  return leg.results.map((entry) => entry.when.key);
}

/** Every leg of a family is a shipped catalog document, never a fixture the test wrote. */
function assertAllPublished(legs: readonly Leg[]): void {
  for (const leg of legs) assert.ok(leg.document.startsWith("scenarios/catalog/"), leg.name + " is not a published catalog document");
}

test("R1-R2: the retry family's two legs differ only in target and expectation", () => {
  const legs = readLegs("retry-context-continuity");
  assertAllPublished(legs);
  assert.equal(legs.length, 2, "the retry family publishes the defect and fix legs");
  const [defect, fix] = legs as [Leg, Leg];
  assert.deepEqual(defect.args, fix.args, "the legs must not differ in args");
  assert.deepEqual(defect.results, fix.results, "the legs must not differ in the result table");
  assert.deepEqual(names(defect), names(fix), "the legs must not differ in the check set");
  assert.notEqual(defect.target.path, fix.target.path, "the target is what must change");
  assert.equal(defect.expect.verdict, "VIOLATION");
  assert.deepEqual([...(defect.expect.failedChecks ?? [])].sort(), ["retry-carries-current-worker-output"], "the defect leg names exactly one failure");
  assert.equal(fix.expect.verdict, "PASS");
  assert.deepEqual(fix.expect.failedChecks ?? [], []);
});

test("R1-R2: the delivery family shares one fact set, and its control only drops assertions", () => {
  const legs = readLegs("delivery-declaration-gate");
  assertAllPublished(legs);
  assert.equal(legs.length, 3, "the delivery family publishes the defect leg plus two fix-target cases");
  const [defect, fix, control] = legs as [Leg, Leg, Leg];
  assert.match(defect.document, /r2-defect/u, "the first leg is the defect reproduction");
  assert.match(fix.name, /fix-undelivered-not-counted$/u);
  assert.match(control.name, /control-delivered-still-passes$/u);

  for (const leg of legs) assert.deepEqual(leg.args, defect.args, leg.name + ": the legs must not differ in args");
  // The defect and the fix are the same trace: only the bytes under test change.
  assert.deepEqual(defect.results, fix.results, "the defect and fix legs must not differ in the result table");
  // The positive control is the one leg whose *data* changes - that is its whole
  // point - and it changes exactly the delivery declaration it is about.
  assert.deepEqual(keysOf(control), keysOf(fix), "the control replays the same launches");
  const outputOf = (leg: Leg): string => String((leg.results[1] as { return?: { output?: unknown } }).return?.output ?? "");
  assert.match(outputOf(fix), /ticket_delivered: false/u, "the fix leg's reviewer declares the ticket undelivered");
  assert.match(outputOf(control), /ticket_delivered: true/u, "the control's reviewer declares it delivered");
  assert.equal(outputOf(control).split("ticket_delivered:")[0], outputOf(fix).split("ticket_delivered:")[0], "and nothing else in the review text moves");

  assert.deepEqual(names(defect), names(fix), "the defect and fix legs must carry the same check set");
  assert.equal(control.target.path, fix.target.path, "the control differs in data, not in bytes: it runs the fix target");

  // The positive control is its own authored leg (the old suite never claimed a
  // shared check set for it): it declares delivery where the other two declare the
  // absence of it, and it asserts the accounting claim its data supports.
  const controlFamilies = familiesOf(control);
  assert.deepEqual(
    controlFamilies,
    ["reviewer-declares-ticket-delivered", "delivered-ticket-still-counted-as-passed"],
    "the control asserts the mirror declaration and the mirror accounting claim",
  );
  assert.ok(!controlFamilies.includes("reviewer-declares-ticket-undelivered"), "the control must not reuse the defect's declaration check");
  assert.equal(defect.expect.verdict, "VIOLATION");
  assert.equal(fix.expect.verdict, "PASS");
  assert.equal(control.expect.verdict, "PASS");
});

test("R3-R4: the infra-budget family shares args, assertions and the injected fault", () => {
  const legs = readLegs("infra-fault-budget");
  assertAllPublished(legs);
  assert.equal(legs.length, 3, "the infra family publishes the defect case, the timeout control and the fix leg");
  const [defect, control, fix] = legs as [Leg, Leg, Leg];
  assert.match(defect.name, /defect-truncation-burns-round$/u);
  assert.match(control.name, /control-timeout-already-infra$/u);
  assert.match(fix.document, /r3-fix/u);

  for (const leg of legs) {
    assert.deepEqual(leg.args, defect.args, leg.name + ": the legs must not differ in args");
    assert.deepEqual(familiesOf(leg), familiesOf(defect), leg.name + ": the legs must not differ in the assertion families");
    assert.equal(names(leg).length, names(defect).length, leg.name + ": no leg may silently drop an assertion");
  }
  // The injected fault is an input, not a variable: the fix replays the same one,
  // and the control differs from the fix in exactly that input.
  assert.deepEqual(defect.results[0], fix.results[0], "the defect and fix legs must inject the same fault");
  assert.equal(control.target.path, defect.target.path, "the control isolates the *signature*, so it must run the defect target");
  // The fix and the control re-dispatch the same interrupted run, so their last
  // assertion addresses the same pair; the defect leg's addresses the business
  // round it wrongly spends instead.
  assert.deepEqual(names(control), names(fix), "the control reuses the fix's assertions verbatim");
  assert.notDeepEqual(names(defect), names(fix), "the defect leg's continuation is a different pair of launches");
  // Only the continuation differs, and it is the documented one: the defect spends a
  // business round, the fix re-dispatches the interrupted run.
  // The two continuations are different launch tables, not one table copied twice: if
  // the defect leg were handed the fix's continuation, the business round it spends
  // would disappear and this guard would go quiet.
  assert.notDeepEqual(defect.results.slice(1), fix.results.slice(1), "the defect and fix continuations must describe different launches");
  assert.deepEqual(
    defect.results.slice(1).map((entry) => entry.when.key),
    ["440-w2", "440-r2"],
    "the defect continuation is the business round it really spends",
  );
  assert.deepEqual(
    fix.results.slice(1).map((entry) => entry.when.key),
    ["resume-440-r1", "440-r1"],
    "the fix continuation is the infra re-dispatch",
  );
  assert.deepEqual(control.results.slice(1), fix.results.slice(1), "the control reuses the fix's continuation; only the class of the fault differs");
  assert.notDeepEqual(control.results[0], fix.results[0], "the control injects the already-covered timeout class");
  assert.equal(defect.expect.verdict, "VIOLATION");
  assert.equal(fix.expect.verdict, "PASS");
  assert.equal(control.expect.verdict, "PASS");
});

test("R3-R4: the wave family's defect table is the fix table minus exactly the second wave", () => {
  const legs = readLegs("wave-closing-denominator");
  assertAllPublished(legs);
  assert.equal(legs.length, 2, "the wave family publishes a defect and a fix leg");
  const [defect, fix] = legs as [Leg, Leg];
  assert.match(defect.document, /wave-gate-defect/u);
  assert.match(fix.document, /wave-gate-fix/u);

  assert.deepEqual(defect.args, fix.args, "the legs must not differ in args");
  assert.deepEqual(names(defect), names(fix), "the legs must not differ in the check set");
  assert.deepEqual(fix.results.slice(0, defect.results.length), defect.results, "the fix table must contain the defect table verbatim, in order");
  assert.deepEqual(
    fix.results.slice(defect.results.length).map((entry) => entry.when.key),
    ["prep-w2"],
    "the only entry the defect never reaches is the second wave's prep",
  );
  assert.equal(defect.expect.verdict, "VIOLATION");
  assert.deepEqual(failedFamilies(defect), ["wrong-denominator-does-not-block-later-waves"]);
  assert.equal(fix.expect.verdict, "PASS");
});

test("R5-R6: the interrupted-ledger family is one fact set, and each ending flips only the target", () => {
  const legs = readLegs("interrupted-run-ledger");
  assertAllPublished(legs);
  assert.equal(legs.length, 4, "four legs: two endings times ledger / no-ledger");
  const [first] = legs as [Leg];
  for (const leg of legs) {
    assert.deepEqual(leg.args, first.args, leg.name + ": the legs must not differ in args");
    assert.deepEqual(leg.results, first.results, leg.name + ": the legs must not differ in the result table");
    assert.deepEqual(names(leg), names(first), leg.name + ": the legs must not differ in the check set");
  }
  for (const ending of ["stop", "timeout"]) {
    const ledger = legs.find((leg) => leg.name.includes(ending + "-ledger"));
    const noLedger = legs.find((leg) => leg.name.includes(ending + "-no-ledger"));
    assert.ok(ledger !== undefined && noLedger !== undefined, ending + ": both legs must be published");
    assert.deepEqual(ledger.controls, noLedger.controls, ending + ": the ending mechanism must be identical");
    assert.notEqual(ledger.target.path, noLedger.target.path, ending + ": the target is what must change");
    assert.equal(ledger.expect.verdict, "PASS");
    assert.equal(noLedger.expect.verdict, "VIOLATION");
    assert.deepEqual(
      [...(noLedger.expect.failedChecks ?? [])].map((name) => name.split("/")[0]).filter((name, index, all) => all.indexOf(name) === index).sort(),
      ["continuation-carries-completed-ledger"],
      ending + ": the missing ledger is the one mechanism that reds",
    );
  }
});

test("R5-R6: the write-discipline family's two checks cannot drift apart", () => {
  const legs = readLegs("concurrent-write-discipline");
  assertAllPublished(legs);
  assert.equal(legs.length, 4, "four legs: same cwd, different cwd, read-only and serial");
  const expectedChecks = ["declaration-covers-every-launch", "same-cwd-write-intervals-must-not-overlap"];
  const declarations = new Map<string, readonly unknown[]>();

  for (const leg of legs) {
    assert.deepEqual(names(leg), expectedChecks, leg.name + ": every leg declares coverage and overlap, nothing else");
    const session = leg.args["session"] as { participants: { key: string }[]; cwds: Record<string, string> };
    const declared = leg.checks.map((check) => (check.with as { participants?: readonly unknown[] } | undefined)?.participants);
    assert.equal(declared.length, 2);
    assert.ok(declared[0] !== undefined && declared[1] !== undefined, leg.name + ": both checks must declare the participants");
    // JSON has no shared references, so "one value, not a copy" is not expressible here:
    // what is expressible - and what actually matters - is that the two declarations
    // cannot drift apart without this reding.
    assert.deepEqual(declared[0], declared[1], leg.name + ": both checks must carry the same declaration, so neither can drift");

    const declaredKeys = (declared[0] as { key: string }[]).map((entry) => entry.key);
    assert.deepEqual(session.participants.map((entry) => entry.key), declaredKeys, leg.name + ": args must launch exactly the declared participants");
    assert.deepEqual(keysOf(leg), declaredKeys, leg.name + ": the table must describe exactly the declared participants");
    assert.deepEqual(Object.keys(session.cwds).sort(), [...declaredKeys].sort(), leg.name + ": every declared key needs a cwd");
    declarations.set(leg.name, declared[0] as readonly unknown[]);
  }

  const writerLegs = legs.filter((leg) => !leg.name.includes("reader"));
  const [firstWriter] = writerLegs;
  assert.ok(firstWriter !== undefined, "the family must publish at least one writer leg");
  const shared = declarations.get(firstWriter.name);
  assert.ok(shared !== undefined, "the writer leg must declare its participants");
  for (const leg of writerLegs) {
    assert.deepEqual(declarations.get(leg.name), shared, leg.name + ": the three writer legs declare the same participants and writes");
  }
  const reader = legs.find((leg) => leg.name.includes("reader"));
  assert.ok(reader !== undefined);
  const readerDeclaration = (declarations.get(reader.name) ?? []) as { key: string; role: string; writes: string[] }[];
  assert.deepEqual(
    readerDeclaration.filter((entry) => entry.role === "reader").map((entry) => [entry.key, entry.writes]),
    [["probe", []]],
    "the read-only leg declares a reader that writes nothing",
  );
  assert.equal(
    readerDeclaration.some((entry) => entry.role === "merger"),
    false,
    "the read-only leg declares no merger, so its PASS cannot come from a missing writer",
  );
});
