/**
 * R7 - the verdict line decides, a quoted mention does not (subagent-workflows#42).
 *
 * Four things are proved here, and they are different kinds of fact:
 *
 * 1. **the legs** - the frozen defect reds *only* on the named check; the authored
 *    counterfactual and its three controls pass, so "PASS vs FAIL / conflict /
 *    missing" are all classified correctly;
 * 2. **the counterfactual is the fixture** - `patches.ts` applied to the defect
 *    bytes equals `fix/pipeline-lanes.js` byte for byte, and the patch refuses a
 *    target that no longer carries its two anchors;
 * 3. **each control has teeth** - the three atomic mutations below are the three
 *    ways a "fix" can be wrong (look for PASS anywhere / take the first line /
 *    fall back to full text). Each one must turn its control leg red, and each is
 *    applied to in-memory bytes only, so the committed fixtures never move;
 * 4. **the bounds of the claim** - this is a counterfactual: upstream #42 is open.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applyVerdictLineFix, VERDICT_ANCHORS } from "../../scenarios/fixtures/pipeline-lanes/patches.ts";
import * as r7Defect from "../../scenarios/r7/defect-verdict-quoted-fail.ts";
import * as r7Fix from "../../scenarios/r7/fix-verdict-line-only.ts";
import * as r7ControlQuotedPass from "../../scenarios/r7/control-quoted-pass.ts";
import * as r7ControlConflict from "../../scenarios/r7/control-conflicting-lines.ts";
import * as r7ControlDecorated from "../../scenarios/r7/control-decorated-verdict-line.ts";
import * as r7ControlMissing from "../../scenarios/r7/control-missing-verdict.ts";
import { R7_CHECK_NAMES } from "../../scenarios/r7/definition.ts";
import { SCENARIO_ROOT, fixtureDigest, fixtureText, notPassedCheckNames, runIncident } from "./r3-r4-harness.ts";
import { scenarioHarness } from "./fixtures.ts";

const AGENTS = ["worker", "reviewer"] as const;
const DEFECT_PATH = "fixtures/pipeline-lanes/defect/pipeline-lanes.js";
const FIX_PATH = "fixtures/pipeline-lanes/fix/pipeline-lanes.js";

test("R7 legs: the frozen defect reds only on the verdict line; fix and controls pass", async () => {
  // `lane` is the carrier's own classification for the single lane: the fix must be
  // the only leg whose lane reads PASS, and the two "not a pass" controls must be
  // FAIL_OR_MISSING (the carrier has no third word for it).
  const cases = [
    { file: "r7/defect-verdict-quoted-fail.ts", module: r7Defect, verdict: "VIOLATION", lane: "FAIL_OR_MISSING", failed: [R7_CHECK_NAMES.verdictLine] },
    { file: "r7/fix-verdict-line-only.ts", module: r7Fix, verdict: "PASS", lane: "PASS", failed: [] },
    { file: "r7/control-quoted-pass.ts", module: r7ControlQuotedPass, verdict: "PASS", lane: "FAIL_OR_MISSING", failed: [] },
    { file: "r7/control-conflicting-lines.ts", module: r7ControlConflict, verdict: "PASS", lane: "FAIL_OR_MISSING", failed: [] },
    { file: "r7/control-decorated-verdict-line.ts", module: r7ControlDecorated, verdict: "PASS", lane: "PASS", failed: [] },
    { file: "r7/control-missing-verdict.ts", module: r7ControlMissing, verdict: "PASS", lane: "FAIL_OR_MISSING", failed: [] },
  ];
  for (const item of cases) {
    const result = await runIncident({ scenarioFile: item.file, module: item.module, agents: [...AGENTS] });
    assert.equal(result.verdict, item.verdict, item.file + ": verdict");
    assert.deepEqual(notPassedCheckNames(result), item.failed, item.file + ": the red check must be exactly the declared one");
    assert.equal(result.expectation.matched, true, item.file + ": the run must match the scenario's own expectation");
    const lanes = (result.result.value as { lanes?: readonly { verdict?: unknown }[] })?.lanes ?? [];
    assert.equal(lanes.length, 1, item.file + ": one lane");
    assert.equal(lanes[0]?.verdict, item.lane, item.file + ": the carrier's classification of the lane");
  }
});

test("R7: the authored counterfactual is exactly what patches.ts derives from the frozen bytes", () => {
  const defect = readFileSync(join(SCENARIO_ROOT, DEFECT_PATH), "utf8");
  const fix = readFileSync(join(SCENARIO_ROOT, FIX_PATH), "utf8");
  assert.equal(applyVerdictLineFix(defect), fix, "the committed fix must be the patch applied to the committed defect");
  assert.equal(fixtureDigest(DEFECT_PATH), "5fdf83ea258f8e7ae8567da137bf2145178c05ed7405c7a47062ddb04d7a7f46");
  assert.equal(fixtureDigest(FIX_PATH), "2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80");
});

test("R7: the patch refuses a target whose anchors are gone (no silent blind edit)", () => {
  const defect = readFileSync(join(SCENARIO_ROOT, DEFECT_PATH), "utf8");
  assert.throws(() => applyVerdictLineFix(defect.replace(VERDICT_ANCHORS.decision, "")), /no longer carries the two R7 anchors/u);
  assert.throws(() => applyVerdictLineFix(defect + VERDICT_ANCHORS.decision), /no longer carries the two R7 anchors/u);
});

/** Applies one mutation to the fix bytes and runs one control leg over them. */
async function runMutated(input: { readonly find: string; readonly replace: string; readonly leg: typeof r7ControlQuotedPass }) {
  const fix = readFileSync(join(SCENARIO_ROOT, FIX_PATH), "utf8");
  assert.ok(fix.includes(input.find), "the mutation anchor must exist in the committed fix");
  const definition = input.leg.default;
  const harness = scenarioHarness();
  try {
    return await harness.run({
      // replaceAll: a literal can also appear in a comment, and a single `replace`
      // would operate on the comment instead of the rule (same trap as r8).
      script: fix.split(input.find).join(input.replace),
      args: { ...definition.args },
      results: definition.results,
      checks: definition.checks,
      expect: definition.expect,
    });
  } finally {
    harness.dispose();
  }
}

test("R7 teeth: looking for PASS anywhere lets a real FAIL through", async () => {
  const result = await runMutated({
    find: 'const passed = verdictLineOf(text) === "PASS";',
    replace: "const passed = PASS_RE.test(text);",
    leg: r7ControlQuotedPass,
  });
  assert.deepEqual(notPassedCheckNames(result), [R7_CHECK_NAMES.verdictLine], "only the named check may red");
  assert.match(result.checks.find((check) => check.name === R7_CHECK_NAMES.verdictLine)?.message ?? "", /must never be counted as passed/u);
});

test("R7 teeth: reading only the first verdict line lets a conflict through", async () => {
  const result = await runMutated({
    find: "\tfor (let i = 1; i < found.length; i += 1) if (found[i] !== found[0]) return \"CONFLICT\";",
    replace: "\t// mutation: first line wins",
    leg: r7ControlConflict,
  });
  assert.deepEqual(notPassedCheckNames(result), [R7_CHECK_NAMES.verdictLine], "a conflict must not become a pass");
});

test("R7 teeth: falling back to the full text resurrects the incident", async () => {
  const result = await runMutated({
    find: 'if (found.length === 0) return "MISSING";',
    replace: 'if (found.length === 0) return PASS_RE.test(String(text)) ? "PASS" : "MISSING";',
    leg: r7ControlMissing,
  });
  assert.deepEqual(notPassedCheckNames(result), [R7_CHECK_NAMES.verdictLine], "a missing verdict line must not be inferred from prose");
});

test("R7 teeth: the line-head decoration tolerance is part of the contract", async () => {
  const result = await runMutated({
    find: "^[\\s#>*_`-]*VERDICT",
    replace: "^VERDICT",
    leg: r7ControlDecorated,
  });
  assert.deepEqual(notPassedCheckNames(result), [R7_CHECK_NAMES.verdictLine], "a '## VERDICT: PASS' line must stay the verdict");
});

test("R7 teeth: the post-colon decoration tolerance is part of the contract", async () => {
  const result = await runMutated({
    find: "\\s*(?:\\*\\*|__|`)?\\s*(PASS|FAIL)",
    replace: "\\s*(PASS|FAIL)",
    leg: r7ControlDecorated,
  });
  assert.deepEqual(notPassedCheckNames(result), [R7_CHECK_NAMES.verdictLine], "a 'VERDICT: **PASS**' line must stay the verdict");
});
test("R7: the committed fixtures are untouched by the mutation runs", () => {
  assert.equal(fixtureDigest(DEFECT_PATH), "5fdf83ea258f8e7ae8567da137bf2145178c05ed7405c7a47062ddb04d7a7f46");
  assert.equal(fixtureDigest(FIX_PATH), "2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80");
  assert.equal(fixtureText(DEFECT_PATH).length > 0, true);
});
