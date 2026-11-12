/**
 * R9-R13 four-axis differential (lane C3, pi-workflow-simulator#67).
 *
 * Every migrated leg is judged twice from the same published bytes: the frozen TypeScript
 * module re-bound to the carrier's pinned target, and the JSON case the carrier publishes.
 * The two runs must agree on all four axes the contract names (contract #44 section Q5,
 * #43 section 3):
 *
 * - `execution.outcome` - how the target ended;
 * - the launch trace - `key@occurrence` in order **and** every launch's params, because a
 *   check that passes on a different dispatch is not the same check;
 * - `verdict`;
 * - the failed-check set - empty on both sides, asserted explicitly rather than inferred
 *   from "the verdict is PASS".
 *
 * A green leg cannot prove much on its own, which is why the red side lives in
 * `r9-r13-pack-teeth.test.ts`: each carrier's witness is a real rerun of a mutated case and
 * must be a VIOLATION with exactly the declared failure set.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { LEG_ROWS, failedChecksOf, makeRunRoot, paramsOf, ran, runJsonLeg, runTsLeg, sequenceOf } from "./r9-r13-pack.ts";

const root = makeRunRoot();

test.after(() => {
  root.dispose();
});

test("the differential covers every migrated leg", () => {
  assert.equal(LEG_ROWS.length, 25, "25 runnable legs; the two shared definitions are not legs");
  const carriers = new Set(LEG_ROWS.map((row) => row.carrier));
  assert.equal(carriers.size, 12, "12 carriers");
});

for (const row of LEG_ROWS) {
  test(`four-axis differential: ${row.directory}/${row.file}`, async () => {
    const legacy = await runTsLeg(row, root);
    const published = ran(await runJsonLeg(row, root));
    const label = row.carrier + "/" + String(row.caseName);

    // Axis 1 - how the target ended.
    assert.equal(legacy.execution.outcome, "completed", label + ": the legacy run must complete");
    assert.equal(published.run.execution.outcome, legacy.execution.outcome, label + ": the JSON run must end the same way");

    // Axis 2 - the dispatch: order, occurrence, and every launch's params.
    assert.deepEqual(sequenceOf(published.run), sequenceOf(legacy), label + ": the launch trace must be identical");
    assert.deepEqual(paramsOf(published.run), paramsOf(legacy), label + ": every launch must carry the same params");
    assert.ok(sequenceOf(legacy).length > 0, label + ": a leg with no launch would make the trace axis vacuous");

    // Axis 3 - the verdict.
    assert.equal(legacy.verdict, "PASS", label + ": the legacy leg is green");
    assert.equal(published.run.verdict, legacy.verdict, label + ": the JSON case must judge the same");

    // Axis 4 - the failure set, asserted on both sides instead of inferred.
    assert.deepEqual(failedChecksOf(legacy), [], label + ": the legacy leg has no failed check");
    assert.deepEqual(failedChecksOf(published.run), [], label + ": the JSON case has no failed check");
    assert.equal(published.run.expectation.matched, true, label + ": the JSON case must reproduce its own declaration");
  });
}
