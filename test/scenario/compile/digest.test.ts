import test from "node:test";
import assert from "node:assert/strict";
import { DRAFT_SINGLE, makeCompileFixture } from "./fixtures.ts";
import { compiledOf } from "./outcomes.ts";

/**
 * Exact Case Digest (contract #43 section 3): defaults first, object keys sorted,
 * only `results` and `failedChecks` reordered. Every assertion below therefore
 * compares two *compiled* documents - the digest is measured on the production
 * compile path, not on a private canonicalizer.
 */
function digestOf(
  fixture: ReturnType<typeof makeCompileFixture>,
  relativePath: string,
  document: Record<string, unknown>,
): string {
  fixture.write(relativePath, document);
  return compiledOf(fixture.compile(relativePath)).exactCaseDigest;
}

test("results order and object key order do not change the exact case digest", () => {
  const fixture = makeCompileFixture();
  try {
    const forward = digestOf(
      fixture,
      DRAFT_SINGLE,
      fixture.single({
        results: [
          { when: { key: "a" }, return: { ok: true, output: "PASS" } },
          { when: { key: "b" }, return: { ok: true, output: "B" } },
        ],
      }),
    );
    const reordered = digestOf(
      fixture,
      DRAFT_SINGLE,
      fixture.single({
        results: [
          { when: { key: "b" }, return: { output: "B", ok: true } },
          { when: { key: "a" }, return: { output: "PASS", ok: true } },
        ],
      }),
    );
    assert.equal(reordered, forward, "two cases that answer the same launches are duplicates");
  } finally {
    fixture.dispose();
  }
});

test("defaults are applied before hashing", () => {
  const fixture = makeCompileFixture();
  try {
    const sparse = digestOf(fixture, DRAFT_SINGLE, fixture.single());
    const explicit = digestOf(
      fixture,
      DRAFT_SINGLE,
      fixture.single({
        results: [{ when: { key: "a", occurrence: 1 }, return: { ok: true, output: "PASS" } }],
        controls: [],
        expect: { verdict: "PASS", failedChecks: [] },
      }),
    );
    assert.equal(explicit, sparse, "omitted occurrence/controls/failedChecks are the documented defaults");
  } finally {
    fixture.dispose();
  }
});

test("a different invariant, argument or target changes the digest", () => {
  const fixture = makeCompileFixture();
  try {
    const base = digestOf(fixture, DRAFT_SINGLE, fixture.single());
    const otherCheck = digestOf(
      fixture,
      DRAFT_SINGLE,
      fixture.single({
        checks: [
          {
            name: "verdict-is-pass",
            predicate: "result.field@1",
            with: { path: "/verdict", op: "equals", expected: "FAIL" },
          },
        ],
      }),
    );
    const otherArgs = digestOf(fixture, DRAFT_SINGLE, fixture.single({ args: { wave: "W2" } }));
    const otherTarget = digestOf(
      fixture,
      DRAFT_SINGLE,
      fixture.single({ target: { path: fixture.targetPath, sha256: "0".repeat(64) } }),
    );
    for (const [name, digest] of [
      ["check", otherCheck],
      ["args", otherArgs],
      ["target", otherTarget],
    ] as const) {
      assert.notEqual(digest, base, `a different ${name} must be a different exact case`);
    }
  } finally {
    fixture.dispose();
  }
});

test("control order is a sequence, so reordering the steps changes the digest", () => {
  const fixture = makeCompileFixture();
  try {
    const results = [
      { when: { key: "a" }, return: { ok: true, output: "PASS" } },
      { when: { key: "b" }, return: { ok: true, output: "B" } },
    ];
    const first = digestOf(
      fixture,
      DRAFT_SINGLE,
      fixture.single({ results, controls: [{ resolve: { key: "a" } }, { resolve: { key: "b" } }] }),
    );
    const swapped = digestOf(
      fixture,
      DRAFT_SINGLE,
      fixture.single({ results, controls: [{ resolve: { key: "b" } }, { resolve: { key: "a" } }] }),
    );
    assert.notEqual(swapped, first, "controls are ordered evidence, not a set");
  } finally {
    fixture.dispose();
  }
});

test("meta, title, teeth, source and the file path are excluded from the digest", () => {
  const fixture = makeCompileFixture();
  try {
    const first = digestOf(
      fixture,
      "scenarios/drafts/incident/run-1/one.scenario.json",
      fixture.single({ meta: { family: "workflow-closeout", name: "one", title: "First title" } }),
    );
    const second = digestOf(
      fixture,
      "scenarios/drafts/incident/run-2/two.scenario.json",
      fixture.single({
        meta: { family: "workflow-closeout", name: "two", title: "Another title" },
        source: { kind: "synthetic", rationale: "same behaviour, different evidence" },
      }),
    );
    assert.equal(second, first, "the digest describes behaviour, not the file that carries it");
  } finally {
    fixture.dispose();
  }
});
