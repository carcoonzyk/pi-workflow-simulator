import test from "node:test";
import assert from "node:assert/strict";
import { caseOf, makeDedupeFixture, reportOf } from "./fixtures.ts";

/**
 * The report carries plain data, not the reader's own records (ticket #62).
 *
 * The strict reader is jsonc-parser, and the values it hands back are
 * null-prototype records at *every* depth (`Object.getPrototypeOf(value) === null`).
 * A report that re-exported them would still print as the same JSON, but a consumer
 * doing a structural comparison (`assert.deepStrictEqual`, a schema validator that
 * re-checks prototypes, keying a Map by shape) would see a *different* value for
 * byte-identical input - a difference with no bearing on the only question this
 * report answers, "are these two cases the same case?".
 *
 * So `case-facts.ts` copies `args` into ordinary objects and arrays. That copy is
 * the mechanism under guard here. The assertions walk every node the report
 * carries and list the JSON pointers that are not plain data, so a *shallow* copy
 * (root plain, nested still the reader's records) fails on the nested pointer
 * instead of passing because "it is not the reader's root object".
 */
const RUN_DIR = "scenarios/drafts/incident/run-1";

/** `args` with nesting: an object in an object, objects in an array, a null leaf. */
const NESTED_ARGS = {
  wave: "W1",
  tags: ["a", "b"],
  nested: { lane: "B3", deep: { flag: true, count: 2 }, list: [{ k: 1 }, { k: null }] },
};

/** JSON pointers of every object/array node that is not plain data (`""` = the root). */
function nonPlainPointers(value: unknown): readonly string[] {
  const found: string[] = [];
  const visit = (node: unknown, pointer: string): void => {
    if (Array.isArray(node)) {
      if (Object.getPrototypeOf(node) !== Array.prototype) found.push(pointer);
      node.forEach((entry: unknown, index) => {
        visit(entry, `${pointer}/${String(index)}`);
      });
      return;
    }
    if (node !== null && typeof node === "object") {
      if (Object.getPrototypeOf(node) !== Object.prototype) found.push(pointer);
      for (const key of Object.keys(node)) visit((node as Readonly<Record<string, unknown>>)[key], `${pointer}/${key}`);
    }
  };
  visit(value, "");
  return found;
}

test("a scanned single scenario reports args as plain data at every depth", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(`${RUN_DIR}/plain.scenario.json`, fixture.single({ meta: { family: "workflow-closeout", name: "plain", title: "Plain args" }, args: NESTED_ARGS }));
    const report = reportOf(fixture.analyze());
    const entry = caseOf(report, "workflow-closeout/plain");

    assert.deepEqual(
      nonPlainPointers(entry.args),
      [],
      "every node of the reported args must be an ordinary object or array, never a reader-internal record",
    );
    assert.deepEqual(entry.args, NESTED_ARGS, "the copy is lossless: the reported args is the authored args");
  } finally {
    fixture.dispose();
  }
});

test("a pack case and its group both report the pack args as plain data", () => {
  const fixture = makeDedupeFixture();
  try {
    fixture.write(
      `${RUN_DIR}/nested.pack.json`,
      fixture.pack(
        [fixture.packCase("pass-expected"), fixture.packCase("fail-expected", { expect: { verdict: "VIOLATION", failedChecks: ["verdict-is-pass"] } })],
        { args: NESTED_ARGS },
      ),
    );
    const report = reportOf(fixture.analyze());
    const entry = caseOf(report, "workflow-closeout/carrier-pack--pass-expected");
    const group = report.groups.find((candidate) => candidate.argsDigest === entry.argsDigest);

    assert.ok(group !== undefined, "the pack group is keyed on the args digest the case carries");
    assert.deepEqual(nonPlainPointers(entry.args), [], "a pack case carries the pack args in plain form too");
    assert.deepEqual(nonPlainPointers(group.args), [], "the group's readable args is the same plain data, not a second copy of the reader's records");
    assert.deepEqual(group.args, NESTED_ARGS, "the group shows the args a human merges on, verbatim");
  } finally {
    fixture.dispose();
  }
});
