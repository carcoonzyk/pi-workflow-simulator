/**
 * R4 - "the closing denominator is the lanes this wave actually ran" (D-1).
 *
 * Incident: `subagent-workflows#7` -> `#14` (ADR-016), corpus section 2.4, D-1.
 * A multi-wave run counts its closing denominator over **declared** lanes, but
 * `passed` only ever holds the lanes that really ran; prep marks the already
 * merged ones `MERGED` and the flow skips them. One skipped lane is therefore
 * enough to declare the wave unclosed, `break` the wave loop, and silently never
 * run any later wave.
 *
 * The module owns the scenario: the reconstructed args, the prep/declave
 * declaration text, and the four named checks both legs run. The legs differ in
 * the target (current fixed `dist/wave-gate.js` vs the documented pre-fix
 * denominator revert) and in whether the table describes wave 2 at all - which is
 * itself the observable consequence under test.
 *
 * Evidence boundary (design #6 section 5): `MERGED` / `INTEGRATED` /
 * `LANE_AHEAD` are scenario-provided structured declarations inside prep's
 * output. The scenario proves the workflow acts on that declaration; it does not
 * claim any git fact holds.
 */
import assert from "node:assert/strict";
import type {
  CallProjection,
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import { callOf, childOutput, requireRecord, reportOf } from "../shared/evidence.ts";

/** The incident's project (D-1 came out of the `aether-ag-waves` acceptance run). */
export const R4_PROJECT = "aether";

/**
 * D-1 names no ticket ids, so these are **scenario-declared placeholders** for the
 * wave plan, not a claim about any real ticket. The target only interpolates them
 * into prompt text; nothing here asserts that a ticket exists.
 */
export const R4_TICKETS = { merged: 101, ran: 102, resumed: 103 } as const;

/**
 * A stable repository path. The target only interpolates it into prompt text - the
 * simulator never reads or writes it - and pinning it keeps the recorded tasks
 * byte-reproducible across runs.
 */
export const R4_REPO_CWD = "/mnt/tmp/pi-workflow-simulator/aether";

const lane = (id: string, branch: string, ticket: string, task: string): Readonly<Record<string, unknown>> => ({
  id,
  branch,
  cwd: `${R4_REPO_CWD}/worktrees/${id}`,
  ticket,
  task,
});

/** Wave 1 declares two lanes: one already merged, one still to build. */
const LANE_A = lane("lane-a", "lane/a", `${R4_PROJECT}#${R4_TICKETS.merged}`, "Build the cooldown accounting fix (already merged in a previous run).");
const LANE_B = lane("lane-b", "lane/b", `${R4_PROJECT}#${R4_TICKETS.ran}`, "Build the retry-budget guard.");

/** Wave 2 is a *resumed* wave: its lane was already merged by a previous run. */
const LANE_C = lane("lane-c", "lane/c", `${R4_PROJECT}#${R4_TICKETS.resumed}`, "Build the receipt cache invalidation (already merged in a previous run).");

export const R4_ARGS: Readonly<Record<string, unknown>> = {
  session: { repoCwd: R4_REPO_CWD, mapRef: `${R4_PROJECT}#7` },
  // `args.integrate` must be present: the multi-wave closing check only runs on the
  // integration branch of the wave body (SOURCE.md section 4).
  integrate: { cwd: `${R4_REPO_CWD}/integrate`, branch: "lane/integrate", tickets: [`${R4_PROJECT}#${R4_TICKETS.merged}`] },
  waves: [
    { id: "w1", lanes: [LANE_A, LANE_B] },
    { id: "w2", lanes: [LANE_C] },
  ],
};

/** prep's machine-readable declaration: one lane already merged, the other still ahead. */
const PREP_W1 = [
  "PREP_OK",
  "MERGED lane-a",
  "LANE_AHEAD lane-a 4",
  "LANE_AHEAD lane-b 2",
  "",
  "worktrees: lane-a exists (branch lane/a), lane-b created. 只做了幂等补齐，没有 reset 任何分支。",
].join("\n");

/** Wave 2's prep: its lane is merged and the integration branch already contains it. */
const PREP_W2 = [
  "PREP_OK",
  "MERGED lane-c",
  "INTEGRATED",
  "LANE_AHEAD lane-c 3",
  "",
  "worktrees: lane-c exists (branch lane/c)。集成分支已含本波全部 lane。",
].join("\n");

/** The launches both legs share: prep, the lane that really ran, and one integration. */
export const R4_SHARED_RESULTS: readonly ResultEntry[] = [
  { when: { key: "prep-w1" }, return: { ok: true, output: PREP_W1 } },
  { when: { key: "lane-lane-b-worker-r1" }, return: { ok: true, output: "lane-b delivered: guard wired, gate green." } },
  { when: { key: "lane-lane-b-reviewer-r1" }, return: { ok: true, output: "VERDICT: PASS\nDEVIATION: NONE" } },
  { when: { key: "integrate-worker-r1" }, return: { ok: true, output: "merged lane/b into lane/integrate; gate rc=0" } },
  { when: { key: "integrate-reviewer-r1" }, return: { ok: true, output: "VERDICT: PASS\nDEVIATION: NONE" } },
];

/** The one launch only a target that survives wave 1 can make. */
export const R4_WAVE_TWO_RESULTS: readonly ResultEntry[] = [
  { when: { key: "prep-w2" }, return: { ok: true, output: PREP_W2 } },
];

/** The four check names; the defect leg may fail exactly one of them. */
export const R4_CHECK_NAMES = {
  /** Skipped lanes stay in the record; the fix must not "close" the wave by forgetting them. */
  skippedRecorded: "prep-skipped-lanes-are-recorded",
  /** ...and they must not be rebuilt: the wrong fix would re-run what prep skipped. */
  skippedNotRedone: "prep-skipped-lanes-are-not-redone",
  /** The lanes that did run really passed - the wave was healthy, only the count was wrong. */
  ranLanesPassed: "lanes-that-ran-passed",
  /** The defect's precise failure point (design #6 section 3, R4 row). */
  laterWaves: "wrong-denominator-does-not-block-later-waves",
} as const;

/** `report.waves`: the per-wave records the workflow published. */
export function wavesOf(report: Record<string, unknown>): readonly Record<string, unknown>[] {
  const waves = report["waves"];
  if (!Array.isArray(waves)) assert.fail("report.waves must be an array");
  return waves.map((wave, index) => requireRecord(wave, `report.waves[${index}]`));
}

/** One lane-id list from a wave record (`lanes` = ran, `skipped` = prep-declared done). */
function idsOf(wave: Record<string, unknown>, field: string): string[] {
  const list = wave[field];
  if (!Array.isArray(list)) assert.fail(`wave.${field} must be an array`);
  return list.map((entry: unknown, index) => {
    const record = requireRecord(entry, `wave.${field}[${index}]`);
    const id = record["id"];
    if (typeof id !== "string") assert.fail(`wave.${field}[${index}].id must be a string`);
    return id;
  });
}

export const R4_CHECKS: Readonly<Record<string, InvariantCheck>> = {
  [R4_CHECK_NAMES.skippedRecorded]: ({ result }) => {
    const [first] = wavesOf(reportOf(result));
    assert.ok(first !== undefined, "the report must carry the first wave's record");
    const prep = requireRecord(first["prep"], "report.waves[0].prep");
    assert.deepEqual(prep["merged"], ["lane-a"], "prep's MERGED declaration must reach the report");
    assert.deepEqual(
      first["skipped"],
      [{ id: "lane-a", branch: "lane/a", resumed: true }],
      "a skipped lane is recorded as skipped - never dropped, never re-counted",
    );
  },

  [R4_CHECK_NAMES.skippedNotRedone]: ({ calls }) => {
    const rebuilt = calls.map((call: CallProjection) => call.key).filter((key) => /^lane-lane-(a|c)-/.test(key));
    assert.deepEqual(
      rebuilt,
      [],
      "prep declared these lanes MERGED, so nothing may launch them again: 'fix the denominator' must not mean 'redo the work'",
    );
  },

  [R4_CHECK_NAMES.ranLanesPassed]: ({ result, calls }) => {
    const [first] = wavesOf(reportOf(result));
    assert.ok(first !== undefined, "the report must carry the first wave's record");
    assert.deepEqual(idsOf(first, "lanes"), ["lane-b"], "only the lane prep did not skip may appear as run");
    assert.deepEqual(first["lanes"], [{ id: "lane-b", branch: "lane/b", round: 1 }], "the lane that ran passed in round 1");
    assert.match(childOutput(callOf(calls, "lane-lane-b-reviewer-r1")).output, /VERDICT:\s*PASS/);
  },

  [R4_CHECK_NAMES.laterWaves]: ({ result, calls }) => {
    const report = reportOf(result);
    const waves = wavesOf(report);
    const [first, second] = waves;
    assert.ok(first !== undefined, "the report must carry the first wave's record");
    const declared = idsOf(first, "lanes").length + idsOf(first, "skipped").length;
    const skipped = idsOf(first, "skipped").length;
    const ran = idsOf(first, "lanes").length;

    // 1. The precise failure point: the wave is judged against the declared lanes,
    //    not against the ones it ran, so a fully green wave is reported unclosed.
    assert.strictEqual(
      first["ok"],
      true,
      `wave w1 declared ${declared} lanes; prep marked ${skipped} of them MERGED so ${ran} ran and passed. ` +
        `The wrong denominator (${declared} declared lanes) reports w1 as not closed and breaks the wave loop, so w2 never starts.`,
    );

    // 2. ...and the break is what costs the later wave: it was declared, never entered.
    assert.strictEqual(waves.length, 2, "both declared waves must be attempted");
    assert.ok(second !== undefined, "the second wave must have a record");
    assert.strictEqual(second["ok"], true, "wave w2 must close");
    assert.strictEqual(second["stage"], "done");
    callOf(calls, "prep-w2"); // wave 2 was really entered, not synthesized by the check
    assert.deepEqual(second["skipped"], [{ id: "lane-c", branch: "lane/c", resumed: true }]);
    assert.strictEqual(report["ok"], true, "the run as a whole must report success");
    assert.strictEqual(report["stage"], "done");
  },
};

/** One scenario definition; the legs supply `target`, whether wave 2 is reachable, and `expect`. */
export function r4Definition(input: {
  readonly target: ScenarioTarget;
  readonly reachesWaveTwo: boolean;
  readonly expect: ReproductionExpectation;
}): ScenarioDefinition {
  return {
    target: input.target,
    args: R4_ARGS,
    results: input.reachesWaveTwo ? [...R4_SHARED_RESULTS, ...R4_WAVE_TWO_RESULTS] : R4_SHARED_RESULTS,
    checks: R4_CHECKS,
    expect: input.expect,
  };
}
