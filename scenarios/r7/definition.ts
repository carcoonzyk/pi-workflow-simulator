/**
 * R7 - "the verdict line decides, a quoted mention does not" (subagent-workflows#42).
 *
 * Incident: the carrier `dist/pipeline-lanes.js` at `subagent-workflows` `d2ad4a0`
 * decides a lane with `PASS_RE.test(text) && !FAIL_RE.test(text)` - a scan of the
 * **whole** review text. In run `30a93162-fee4-49cc-9e81-6d6fb8482bbe` lane `b4`
 * the reviewer's first line was `VERDICT: PASS` (`blockers_count: 0`), but its
 * recommendations quoted someone else's expected verdict:
 *
 *     L169: ... 加一条负控腿（wave1 的 `lane-b` reviewer 返回 `VERDICT: FAIL`），断言 ...
 *
 * The carrier reported `ok:false / verdict:"FAIL_OR_MISSING" / error:"...双裁决"`.
 * A real PASS was silently failed; only a human reading the frontmatter could tell.
 *
 * This module owns the scenario: the incident's lane args, the four review texts
 * that separate "verdict line" from "mention", and the checks. The legs differ in
 * `target` (frozen defect vs the authored counterfactual in `patches.ts`) and in
 * which review text the result table returns.
 *
 * Evidence boundary: every asserted fact is what the target itself returned
 * (`report.lanes[]`) or what it handed a child (the reviewer's `task`). Nothing
 * here claims a real subagent reviewed anything.
 */
import assert from "node:assert/strict";
import type {
  CheckContext,
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

/** The incident's lane and ticket, verbatim from the #42 report. */
export const R7_LANE = "b4";
export const R7_PROJECT = "pi-workflow-simulator";
export const R7_TICKET = "pi-workflow-simulator#19";

/** A stable worktree string: the target only interpolates it into prompts. */
const WORKTREE = "/mnt/tmp/pi-workflow-simulator/lane-b4";

/** The incident's args, trimmed to the single lane under test. */
export const R7_ARGS: Readonly<Record<string, unknown>> = {
  session: { retries: 1 },
  lanes: [
    {
      id: R7_LANE,
      cwd: WORKTREE,
      ticket: R7_TICKET,
      task: "R7 施工任务：本场景只读 target 自己生成的提示词与返回的报告，不派真实子代理。",
    },
  ],
};

/**
 * The review texts. They differ only in **where** `VERDICT:` appears, which is the
 * whole incident: line vs mention vs conflict vs absent - plus one decorated line,
 * because "the verdict is the first standalone `VERDICT:` line" must be a contract
 * with a case, not a comment.
 *
 * The contract (and the counterfactual's regex) allow Markdown decoration in two
 * places, and only two:
 *
 * - **line head** - `## VERDICT: PASS`, `> VERDICT: PASS`, `- VERDICT: PASS`
 *   (the carrier's own leniency came from scanning, not from an anchor);
 * - **after the colon** - `VERDICT: **PASS**`, `VERDICT: \`PASS\``, `VERDICT: __PASS__`.
 *
 * A `VERDICT:` mention in the middle of a sentence is *not* a verdict line, which is
 * the incident (#42). `control-decorated-verdict-line` keeps this contract
 * observable: removing either decoration class from the counterfactual must red it
 * (see `test/scenario/r7-verdict-line.test.ts`).
 */
export const R7_REVIEW_TEXTS = {
  /** The real shape: PASS on its own line, a FAIL mention inside a recommendation. */
  passWithQuotedFail: [
    "VERDICT: PASS",
    "blockers_count: 0",
    "",
    "## 复核结论",
    "Lane b4 的交付成立：门禁与变异反证都能复现。",
    "",
    "## 建议（非阻断）",
    "L169: 加一条负控腿（wave1 的 `lane-b` reviewer 返回 `VERDICT: FAIL`），断言 `waves[0].ok === false` 且 `waves.length === 1`。",
    "同上一条的期望裁决写作 `VERDICT: FAIL` 只是夹具约定，不是在评本 Lane。",
  ].join("\n"),
  /** The mirror image: a real FAIL whose body quotes a PASS. */
  failWithQuotedPass: [
    "VERDICT: FAIL",
    "blockers_count: 2",
    "",
    "## 阻断项",
    "- 变更没有落在票面点名的文件；上轮 reviewer 写的 `VERDICT: PASS` 因此作废。",
    "- 缺一条能红的守卫。",
  ].join("\n"),
  /** Two real verdict lines that disagree. */
  conflicting: [
    "VERDICT: PASS",
    "",
    "## 复核",
    "前置检查通过。",
    "",
    "VERDICT: FAIL",
    "阻断项：门禁未跑。",
  ].join("\n"),
  /** A decorated but real verdict line: PASS must survive the decoration. */
  decoratedPass: [
    "## VERDICT: **PASS**",
    "blockers_count: 0",
    "",
    "## 复核",
    "交付成立；正文提到别人的 `VERDICT: FAIL` 只是引用。",
  ].join("\n"),
  /** No verdict line at all - only prose that mentions the words. */
  missing: [
    "## 复核",
    "我认为基本没问题，最后一行本应是 VERDICT: PASS 但我没下结论。",
  ].join("\n"),
} as const;

/** Check names; the defect leg may fail exactly one of them. */
export const R7_CHECK_NAMES = {
  /** The incident's precise failure point. */
  verdictLine: "verdict-line-outranks-quoted-mentions",
  /** Fixture premise: the table text really is the shape under test. */
  tableText: "review-text-is-the-declared-table-entry",
  /** Structural: one worker, then one reviewer, in that order. */
  structure: "one-worker-then-one-reviewer",
  /** Structural: the report carries the single lane. */
  reportShape: "report-carries-one-lane",
} as const;

/** Builds the result table for one review text (the worker always delivers). */
export function r7Results(reviewText: string): readonly ResultEntry[] {
  return [
    { when: { key: `${R7_LANE}.worker` }, return: { ok: true, output: "R7_WORKER_DELIVERY: 施工完成，改动已提交。" } },
    { when: { key: `${R7_LANE}.reviewer` }, return: { ok: true, output: reviewText } },
  ];
}

/** The lane record the carrier returned for the single lane. */
interface LaneRecord {
  readonly id?: unknown;
  readonly ok?: unknown;
  readonly verdict?: unknown;
  readonly error?: unknown;
}

function laneOf(result: CheckContext["result"]): LaneRecord {
  const report = reportOf(result);
  const lanes = report["lanes"];
  assert.ok(Array.isArray(lanes) && lanes.length === 1, `the report must carry exactly one lane, got ${JSON.stringify(lanes)}`);
  const lane = lanes[0] as LaneRecord;
  assert.strictEqual(lane.id, R7_LANE, "the lane keeps its id");
  return lane;
}

/** Every leg runs the same four checks; only `expectPass` and the text move. */
export function r7Checks(input: { readonly reviewText: string; readonly expectPass: boolean }): Readonly<Record<string, InvariantCheck>> {
  return {
    [R7_CHECK_NAMES.verdictLine]: ({ result }) => {
      const lane = laneOf(result);
      if (input.expectPass) {
        assert.strictEqual(
          lane.verdict,
          "PASS",
          `a PASS verdict line must decide the lane even when the body quotes VERDICT: FAIL elsewhere; the carrier said ${String(lane.verdict)} (${String(lane.error)})`,
        );
        assert.strictEqual(lane.ok, true, "the lane must be counted as passed");
        assert.strictEqual(lane.error, null, "a passed lane carries no error sentence");
        return;
      }
      assert.strictEqual(lane.ok, false, "a real FAIL / conflict / missing verdict must never be counted as passed");
    },

    [R7_CHECK_NAMES.tableText]: ({ calls }) => {
      const reviewer = callOf(calls, `${R7_LANE}.reviewer`);
      const delivered = String((reviewer.result as { output?: unknown } | undefined)?.output ?? "");
      assert.strictEqual(delivered, input.reviewText, "the reviewer's result must be the declared table text, byte for byte");
    },

    [R7_CHECK_NAMES.structure]: ({ calls }) => {
      assert.deepEqual(callSequence(calls), [`${R7_LANE}.worker@1`, `${R7_LANE}.reviewer@1`], "one worker then one reviewer");
      const task = taskOf(callOf(calls, `${R7_LANE}.reviewer`));
      assert.match(task, new RegExp(`请对 Lane ${R7_LANE} 的全部改动做对抗性审查`), "the reviewer task must be the carrier's own review prompt");
    },

    [R7_CHECK_NAMES.reportShape]: ({ result }) => {
      const report = reportOf(result);
      assert.strictEqual(report["totalLanes"], 1, "one lane in, one lane out");
      assert.strictEqual((report["lanes"] as readonly unknown[]).length, 1);
    },
  };
}

/** One scenario definition; legs supply `target`, the review text and `expect`. */
export function r7Definition(input: {
  readonly target: ScenarioTarget;
  readonly reviewText: string;
  readonly expectPass: boolean;
  readonly expect: ReproductionExpectation;
}): ScenarioDefinition {
  return {
    target: input.target,
    args: R7_ARGS,
    results: r7Results(input.reviewText),
    checks: r7Checks({ reviewText: input.reviewText, expectPass: input.expectPass }),
    expect: input.expect,
  };
}
