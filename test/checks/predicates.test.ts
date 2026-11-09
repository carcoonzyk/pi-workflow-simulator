import test from "node:test";
import assert from "node:assert/strict";
import type { CallProjection } from "../../src/contracts/scenario.ts";
import {
  before,
  calls,
  launch,
  overlaps,
  pending,
  sameCwd,
  sharedWrites,
  taskText,
} from "../../src/checks/predicates.ts";
import * as predicates from "../../src/checks/predicates.ts";

/**
 * Independent fixtures for every shared predicate (lane B5,
 * pi-workflow-simulator#22 item 3).
 *
 * Design #6 section 4 allows shared *pure* helpers but requires each one to carry
 * its own positive and negative fixture, so "the predicate works" is not inferred
 * from a scenario that happens to pass. The table below is the census: a predicate
 * exported without a fixture fails the completeness assertion, and a fixture whose
 * predicate disappears fails it from the other direction.
 */

type PredicateName = "before" | "calls" | "launch" | "overlaps" | "pending" | "sameCwd" | "sharedWrites" | "taskText";

interface CallSpec {
  readonly key: string;
  readonly occurrence?: number;
  readonly openedAt: number;
  readonly settledAt?: number | null;
  readonly outcome?: "fulfilled" | "rejected" | "pending";
  readonly params?: Readonly<Record<string, unknown>>;
  readonly result?: unknown;
}

/** One projection record with the kernel's own defaults: pending means no settlement. */
function record(spec: CallSpec): CallProjection {
  const outcome = spec.outcome ?? (spec.settledAt === undefined ? "pending" : "fulfilled");
  return {
    callId: `call-${spec.key}-${spec.occurrence ?? 1}`,
    key: spec.key,
    occurrence: spec.occurrence ?? 1,
    params: spec.params ?? {},
    openedAt: spec.openedAt,
    settledAt: spec.settledAt ?? null,
    outcome,
    ...(spec.result === undefined ? {} : { result: spec.result }),
  };
}

function cwd(call: CallProjection): string {
  const value = call.params["cwd"];
  return typeof value === "string" ? value : "<none>";
}

const laneA = record({ key: "lane-a", openedAt: 1, settledAt: 4, result: { ok: true, output: "A" } });
const laneB = record({ key: "lane-b", openedAt: 2, settledAt: 5, params: { cwd: "/w/integrate", task: "continue b" } });
const laneA2 = record({ key: "lane-a", occurrence: 2, openedAt: 9, settledAt: 12 });
const held = record({ key: "held", openedAt: 3 });
/** A strictly serial pair: the second opens after the first settled. */
const serialFirst = record({ key: "first", openedAt: 1, settledAt: 2 });
const serialSecond = record({ key: "second", openedAt: 3, settledAt: 4 });
const allSameCwd = [record({ key: "x", openedAt: 1, settledAt: 3, params: { cwd: "/w" } }), record({ key: "y", openedAt: 2, settledAt: 4, params: { cwd: "/w" } })];

interface Probe {
  readonly label: string;
  readonly actual: () => unknown;
  readonly expected: unknown;
}

interface Fixture {
  readonly predicate: PredicateName;
  readonly positive: Probe;
  readonly negative: Probe;
}

const FIXTURES: readonly Fixture[] = [
  {
    predicate: "launch",
    positive: {
      label: "the second occurrence of a key is addressed by its own identity",
      actual: () => launch([laneA, laneA2], { key: "lane-a", occurrence: 2 })?.occurrence,
      expected: 2,
    },
    negative: {
      label: "a key the run never launched is absent, not a fabricated record",
      actual: () => launch([laneA, laneB], { key: "ghost" }),
      expected: undefined,
    },
  },
  {
    predicate: "calls",
    positive: {
      label: "the filter enumerates only the settlement state it names",
      actual: () => calls([laneA, held, laneB], (call) => call.outcome === "fulfilled").map((call) => call.key),
      expected: ["lane-a", "lane-b"],
    },
    negative: {
      label: "a state no launch is in yields an empty set, never a guessed one",
      actual: () => calls([laneA, laneB], (call) => call.outcome === "rejected"),
      expected: [],
    },
  },
  {
    predicate: "pending",
    positive: {
      label: "the launch that never settled is the pending one",
      actual: () => pending([laneA, held, laneB]).map((call) => call.key),
      expected: ["held"],
    },
    negative: {
      label: "a fully settled run has no pending launch",
      actual: () => pending([laneA, laneB]),
      expected: [],
    },
  },
  {
    predicate: "taskText",
    positive: {
      label: "the task the launch carried is readable verbatim",
      actual: () => taskText(laneB),
      expected: "continue b",
    },
    negative: {
      label: "a launch with no string task yields undefined instead of a TypeError",
      actual: () => taskText(laneA),
      expected: undefined,
    },
  },
  {
    predicate: "before",
    positive: {
      label: "a settled launch is before one that opened after its settlement event",
      actual: () => before(serialFirst, serialSecond),
      expected: true,
    },
    negative: {
      label: "an overlapping launch is not a barrier, and a pending launch is never before anything",
      actual: () => [before(laneA, laneB), before(held, laneA), before(serialSecond, serialFirst)],
      expected: [false, false, false],
    },
  },
  {
    predicate: "overlaps",
    positive: {
      label: "interleaved lifetimes intersect",
      actual: () => overlaps(laneA, laneB),
      expected: true,
    },
    negative: {
      label: "touching lifetimes do not overlap: the second began when the first had ended",
      actual: () => overlaps(record({ key: "left", openedAt: 1, settledAt: 2 }), record({ key: "right", openedAt: 2, settledAt: 5 })),
      expected: false,
    },
  },
  {
    predicate: "sameCwd",
    positive: {
      label: "two launches that declared the same worktree agree",
      actual: () => sameCwd(allSameCwd[0] as CallProjection, allSameCwd[1] as CallProjection),
      expected: true,
    },
    negative: {
      label: "different worktrees disagree, and two absent cwds are not the same worktree",
      actual: () => [
        sameCwd(record({ key: "a", openedAt: 1, params: { cwd: "/w" } }), record({ key: "b", openedAt: 2, params: { cwd: "/w2" } })),
        sameCwd(laneA, laneA2),
      ],
      expected: [false, false],
    },
  },
  {
    predicate: "sharedWrites",
    positive: {
      label: "declared write sets intersect on the path both name",
      actual: () => sharedWrites(["internal/server/handler.go", "pool/cooldown.go"], ["internal/server/handler.go"]),
      expected: ["internal/server/handler.go"],
    },
    negative: {
      label: "disjoint declared write sets share nothing",
      actual: () => sharedWrites(["pool/cooldown.go"], ["docs/review.md"]),
      expected: [],
    },
  },
];

test("every exported predicate has exactly one positive and one negative fixture", () => {
  const exported = Object.keys(predicates).sort();
  assert.deepEqual(
    FIXTURES.map((fixture) => fixture.predicate).sort(),
    exported,
    "the fixture table is the census: a new predicate or a removed one must be registered here",
  );
  for (const fixture of FIXTURES) {
    assert.notDeepEqual(fixture.positive.actual(), fixture.negative.actual(), `${fixture.predicate}: the two fixtures must not prove the same thing`);
  }
});

for (const fixture of FIXTURES) {
  test(`predicate ${fixture.predicate}: positive fixture holds`, () => {
    assert.deepEqual(fixture.positive.actual(), fixture.positive.expected, fixture.positive.label);
  });
  test(`predicate ${fixture.predicate}: negative fixture is genuinely negative`, () => {
    assert.deepEqual(fixture.negative.actual(), fixture.negative.expected, fixture.negative.label);
    assert.notDeepEqual(fixture.negative.actual(), fixture.positive.expected, `${fixture.predicate}: the negative fixture must not yield the positive answer`);
  });
}

test("predicates are pure: they never mutate the evidence they read", () => {
  const frozen = Object.freeze([
    Object.freeze({ ...laneA, params: Object.freeze({ task: "a" }) }),
    Object.freeze({ ...laneB, params: Object.freeze({ cwd: "/w/integrate", task: "b" }) }),
    Object.freeze({ ...held, params: Object.freeze({}) }),
  ] as CallProjection[]);
  const snapshot = JSON.parse(JSON.stringify(frozen));
  // Frozen objects throw on a write in module strict mode, so a silent mutation
  // attempt is a failure here rather than a passing no-op.
  calls(frozen);
  launch(frozen, { key: "lane-b" });
  pending(frozen);
  taskText(frozen[0] as CallProjection);
  before(frozen[0] as CallProjection, frozen[1] as CallProjection);
  overlaps(frozen[1] as CallProjection, frozen[2] as CallProjection);
  sameCwd(frozen[0] as CallProjection, frozen[1] as CallProjection);
  sharedWrites(["a.ts"], ["a.ts"]);
  assert.deepEqual(JSON.parse(JSON.stringify(frozen)), snapshot);
  assert.deepEqual(calls(frozen).map(cwd), ["<none>", "/w/integrate", "<none>"]);
});

/**
 * The name-invariance fixture: two pairs that differ only in the *labels* an
 * implementation might be tempted to read. Design #6 section 4 forbids inferring
 * read-only from "reviewer" and permission from "merge", so the conflict query a
 * scenario builds out of these predicates must return the same answer for both.
 */
test("agent and key names carry no meaning: swapping the labels changes no predicate answer", () => {
  const conflict = (left: CallProjection, right: CallProjection, leftWrites: readonly string[], rightWrites: readonly string[]) =>
    sameCwd(left, right) && sharedWrites(leftWrites, rightWrites).length > 0 && overlaps(left, right);

  const plainLeft = record({ key: "lane-a", openedAt: 1, settledAt: 4, params: { agent: "worker", cwd: "/w" } });
  const plainRight = record({ key: "lane-b", openedAt: 2, settledAt: 5, params: { agent: "worker", cwd: "/w" } });
  const namedLeft = record({ key: "integrate-merge", openedAt: 1, settledAt: 4, params: { agent: "oracle", cwd: "/w" } });
  const namedRight = record({ key: "reviewer-check", openedAt: 2, settledAt: 5, params: { agent: "reviewer", cwd: "/w" } });

  const writes = ["internal/server/handler.go"];
  assert.equal(conflict(plainLeft, plainRight, writes, writes), true);
  assert.equal(
    conflict(namedLeft, namedRight, writes, writes),
    conflict(plainLeft, plainRight, writes, writes),
    "a merge/reviewer label must not change the conflict answer",
  );
  // And a read-only participant is excluded by the declared set, not by its name:
  // the same call is a conflict or not depending only on the write sets handed in.
  assert.equal(conflict(plainLeft, plainRight, writes, []), false);
  assert.equal(conflict(namedLeft, namedRight, [], writes), false);
});
