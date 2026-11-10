/**
 * R8 - the review loop must terminate on its own (subagent-workflows#19).
 *
 * Four kinds of fact, kept apart on purpose:
 *
 * 1. **the legs** - the frozen carrier reds only on the prompt-budget check; the
 *    authored bounded counterpart returns `ROUNDS_EXHAUSTED` after exactly three
 *    rounds, and a first-round PASS costs one round;
 * 2. **the unbounded form** - no cap at all ends as `SIMULATION_ERROR` with the
 *    `unknown-call` runner fault, i.e. the *world* ran out of rounds. A `watchdog`
 *    fault would mean the simulator really waited on a timer; the assertion below
 *    rejects that, which is how "no wall clock" is proved rather than promised;
 * 3. **each prompt element has teeth** - dropping any one of the four (#19's
 *    commit existence / command cap / verdict at the deadline / `LIE:`) reds the
 *    named check and its message names exactly the missing element;
 * 4. **the cap and the pass path have teeth** - removing the cap turns the run
 *    into a simulation error, and making the loop always spend its budget reds the
 *    "a pass costs one round" control.
 *
 * Every mutation is applied to in-memory bytes; the committed targets never move.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as r8Defect from "../../scenarios/r8/defect-prompt-budget-missing.ts";
import * as r8Fix from "../../scenarios/r8/fix-bounded-rounds-exhausted.ts";
import * as r8Pass from "../../scenarios/r8/control-pass-first-round.ts";
import { R8_BOUNDED_ARGS, R8_CHECK_NAMES, R8_PROMPT_ELEMENTS, R8_REVIEWS, promptCheck } from "../../scenarios/r8/definition.ts";
import { R8_UNBOUNDED_TARGET } from "../../docs/incidents/entries/shared.ts";
import { SCENARIO_ROOT, fixtureDigest, notPassedCheckNames, runIncident } from "./r3-r4-harness.ts";
import { faultCodes, scenarioHarness } from "./fixtures.ts";

const BOUNDED_PATH = "r8/targets/bounded-review.js";
const UNBOUNDED_PATH = "r8/targets/unbounded-review.js";
const BOUNDED_SHA = "848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0";
/** The digest has one declaration (the ledger's shared constants); this file only consumes it. */
const UNBOUNDED_SHA = R8_UNBOUNDED_TARGET.targetSha256;

test("R8 legs: the frozen carrier reds only on the prompt budget; bounded fix and control pass", async () => {
  const cases = [
    { file: "r8/defect-prompt-budget-missing.ts", module: r8Defect, verdict: "VIOLATION", failed: [R8_CHECK_NAMES.prompt] },
    { file: "r8/fix-bounded-rounds-exhausted.ts", module: r8Fix, verdict: "PASS", failed: [] },
    { file: "r8/control-pass-first-round.ts", module: r8Pass, verdict: "PASS", failed: [] },
  ];
  for (const item of cases) {
    const result = await runIncident({ scenarioFile: item.file, module: item.module, agents: ["worker", "reviewer", "oracle"] });
    assert.equal(result.verdict, item.verdict, item.file + ": verdict");
    assert.deepEqual(notPassedCheckNames(result), item.failed, item.file + ": exactly the declared red check");
    assert.equal(result.expectation.matched, true, item.file + ": the run must match the scenario's own expectation");
  }
});

test("R8: the unbounded loop ends as SIMULATION_ERROR on an unknown call - never on a timer", async () => {
  const script = readFileSync(join(SCENARIO_ROOT, UNBOUNDED_PATH), "utf8");
  assert.equal(fixtureDigest(UNBOUNDED_PATH), UNBOUNDED_SHA);
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script,
      args: { ticket: "u", cwd: "/mnt/tmp/pi-workflow-simulator/pcs", task: "R8 无界形态" },
      results: [
        { when: { key: "u-w1" }, return: { ok: true, output: "round 1" } },
        { when: { key: "u-r1" }, return: { ok: true, output: R8_REVIEWS.fail } },
        { when: { key: "u-w2" }, return: { ok: true, output: "round 2" } },
        { when: { key: "u-r2" }, return: { ok: true, output: R8_REVIEWS.fail } },
        { when: { key: "u-w3" }, return: { ok: true, output: "round 3" } },
        { when: { key: "u-r3" }, return: { ok: true, output: R8_REVIEWS.fail } },
      ],
      checks: {
        [R8_CHECK_NAMES.cap]: () => {
          throw new Error("the unbounded form must never report a verdict");
        },
      },
      expect: { verdict: "SIMULATION_ERROR" },
    });

    assert.equal(result.verdict, "SIMULATION_ERROR", "an exhausted world is a simulation error, not a pass and not a violation");
    assert.deepEqual(faultCodes(result), ["unknown-call"], "the end is a runner fault about an undescribed launch");
    assert.equal(
      faultCodes(result).includes("watchdog"),
      false,
      "a watchdog fault would prove the simulator waited on a wall clock; #28 forbids that",
    );
    assert.match(result.faults[0]?.message ?? "", /u-w4@1/u, "the fourth round is the launch the table never described");
    const last = result.calls[result.calls.length - 1];
    assert.equal(last?.key, "u-w4", "the refused launch is still evidence");
    assert.equal(last?.outcome, "rejected");
  } finally {
    harness.dispose();
  }
});

/**
 * One mutation of the bounded target. `replaceAll` is deliberate: a literal can also
 * appear in the file's own header comment, and a single `replace` would mutate the
 * comment while leaving the code intact - a probe that silently proves nothing.
 */
async function runMutated(input: {
  readonly find: string;
  readonly replace: string;
  readonly checks?: Readonly<Record<string, (context: never) => unknown>>;
  readonly results?: unknown;
}) {
  const script = readFileSync(join(SCENARIO_ROOT, BOUNDED_PATH), "utf8");
  assert.ok(script.includes(input.find), "the mutation anchor must exist in the committed target");
  const definition = r8Fix.default;
  const harness = scenarioHarness();
  try {
    return await harness.run({
      script: script.split(input.find).join(input.replace),
      args: { ...R8_BOUNDED_ARGS },
      results: (input.results ?? definition.results) as never,
      checks: (input.checks ?? definition.checks) as never,
      expect: definition.expect,
    });
  } finally {
    harness.dispose();
  }
}

test("R8 teeth: dropping any one prompt element reds the named check and names that element", async () => {
  const anchors: Readonly<Record<string, string>> = {
    "commit-existence": "git cat-file -e <commit>",
    "command-cap": "最多 2 次",
    "verdict-at-deadline": "到点必判",
    "lie-slot": "LIE: <声称做了但没做；与 DEVIATION 分开>",
  };
  for (const element of R8_PROMPT_ELEMENTS) {
    const anchor = anchors[element.id];
    assert.ok(anchor !== undefined, "every element needs a literal to remove: " + element.id);
    const result = await runMutated({ find: anchor, replace: "（已删除）" });
    assert.deepEqual(notPassedCheckNames(result), [R8_CHECK_NAMES.prompt], element.id + ": only the prompt check may red");
    const message = result.checks.find((check) => check.name === R8_CHECK_NAMES.prompt)?.message ?? "";
    assert.match(message, new RegExp(element.id, "u"), element.id + ": the red message must name the missing element");
  }
});

test("R8 teeth: removing the cap makes the loop unbounded again (SIMULATION_ERROR, not PASS)", async () => {
  const result = await runMutated({
    find: "for (let round = 1; round <= MAX; round += 1) {",
    replace: "for (let round = 1; ; round += 1) {",
  });
  assert.equal(result.verdict, "SIMULATION_ERROR", "without its cap the target cannot produce a verdict");
  assert.deepEqual(faultCodes(result), ["unknown-call"], "the cap is what keeps the run inside the described world");
});

test("R8 teeth: a loop that always spends its budget reds the one-round pass control", async () => {
  const result = await runMutated({
    find: '	if (passed) return { ok: true, verdict: "PASS", rounds: rounds.length, round: round, evidence: rounds };',
    replace: '	if (false && passed) return { ok: true, verdict: "PASS", rounds: rounds.length, round: round, evidence: rounds };',
    // The pass control's checks, over the three-round FAIL table: a loop that never
    // short-circuits keeps spending rounds and cannot read as a first-round pass.
    checks: r8Pass.default.checks,
  });
  assert.deepEqual(notPassedCheckNames(result), [R8_CHECK_NAMES.passCost], "a first-round PASS must stop the loop");
});

test("R8: the committed targets are untouched by the mutation runs", () => {
  assert.equal(fixtureDigest(BOUNDED_PATH), BOUNDED_SHA);
  assert.equal(fixtureDigest(UNBOUNDED_PATH), UNBOUNDED_SHA);
  assert.equal(typeof promptCheck, "function");
});
