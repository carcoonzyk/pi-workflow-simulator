import test from "node:test";
import assert from "node:assert/strict";
import { applyR4Defect } from "../../scenarios/fixtures/wave-gate/patches.ts";
import { R4_ARGS, R4_CHECK_NAMES, R4_SHARED_RESULTS, R4_WAVE_TWO_RESULTS, wavesOf } from "../../scenarios/r4/definition.ts";
import r4Defect from "../../scenarios/r4/defect-wrong-denominator.ts";
import r4Fix from "../../scenarios/r4/fix-denominator-excludes-skipped.ts";
import type { ScenarioRunResult } from "../../src/scenario/index.ts";
import { reportOf, requireRecord } from "../../scenarios/shared/evidence.ts";
import {
  WAVE_GATE_AGENTS,
  checkMessage,
  fixtureDigest,
  fixtureText,
  lineDelta,
  notPassedCheckNames,
  runIncident,
} from "./r3-r4-harness.ts";

/**
 * R4 evidence: "the closing denominator is the lanes this wave actually ran"
 * (lane B4, pi-workflow-simulator#19; incident subagent-workflows#7 -> #14, corpus D-1).
 *
 * Direction is the reverse of R1/R2/R3: history fixed this one, so the fix leg is
 * the real committed artefact and the defect leg is the documented one-block
 * revert (fixtures/wave-gate/SOURCE.md section 2).
 *
 * The defect may fail *only* `wrong-denominator-does-not-block-later-waves`. The
 * other three checks are the negative control for the fix itself: a "fix" that
 * closed the wave by re-running the skipped lane, or by dropping it from the
 * record, would be a worse bug than the incident and turns them red.
 */

const FIX_TARGET = "fixtures/wave-gate/fix/wave-gate.js";
const FIX_SHA = "37fa371178b3a812cb25a024c8239fb5b96e5b50222c842d774e4df3f8560dde";
const DEFECT_TARGET = "fixtures/wave-gate/defect/wave-gate.js";
const DEFECT_SHA = "25e6f119cd5aeeb5fc875fb26dca3729e4bf595508f529d8a76f62ac360363b8";

/** The two lines restored from `7414663:dist/wave-gate.js` lines 671-672, verbatim. */
const HISTORICAL_BLOCK = [
  "\t// 多波收口：只有「本波每条 lane 都过审」且「集成 + 审计双绿」才算 done",
  "\tconst waveOk = gated && passed.length === waveLanes.length;",
].join("\n");

/** The fixed statement (642ae69 / ADR-016), verbatim. */
const FIXED_STATEMENT = "\tconst waveOk = gated && passed.length === lanesToRun.length;";

function failures(result: ScenarioRunResult): string {
  return JSON.stringify(result.checks.filter((check) => check.status !== "passed"));
}

/** The wave-1 record's evidence: identical in both legs, by design. */
function waveOneEvidence(result: ScenarioRunResult): unknown {
  const [first] = wavesOf(reportOf(result.result));
  assert.ok(first !== undefined, "the report must carry the first wave's record");
  return { prep: requireRecord(first["prep"], "wave.prep"), lanes: first["lanes"], skipped: first["skipped"] };
}

test("R4: the fix leg simulates the committed artefact, and the defect leg is the documented one-block revert", () => {
  const fixed = fixtureText(FIX_TARGET);
  assert.equal(fixtureDigest(FIX_TARGET), FIX_SHA, "the fix leg must be subagent-workflows' committed wave-gate artefact");
  assert.equal(fixed.split(FIXED_STATEMENT).length, 2, "the frozen fix must carry the #14 denominator statement exactly once");

  const defect = fixtureText(DEFECT_TARGET);
  assert.equal(fixtureDigest(DEFECT_TARGET), DEFECT_SHA, "the defect leg must be the committed revert file");
  assert.equal(applyR4Defect(fixed), defect, "defect/wave-gate.js must equal applyR4Defect(the frozen fix) byte for byte");

  // The restored block is the historical one, not a paraphrase of it.
  assert.equal(defect.split(HISTORICAL_BLOCK).length, 2, "the historical pre-fix block must be restored verbatim, exactly once");
  assert.ok(!defect.includes(FIXED_STATEMENT), "the defect must not keep the fixed denominator");
  assert.ok(!fixed.includes("passed.length === waveLanes.length"), "the fix must not carry the pre-fix denominator");

  // Exactly one block moves: a fix that also changed retry/audit behaviour could
  // not be described as "only the denominator".
  assert.deepEqual(lineDelta(fixed, defect), { removed: 5, added: 2 }, "R4 is the pre-fix block replacing the fixed block");
});

test("R4: every leg declares the digest of the bytes it actually simulates", () => {
  const legs = [
    { leg: "r4 defect", target: r4Defect.target, path: DEFECT_TARGET, sha: DEFECT_SHA },
    { leg: "r4 fix", target: r4Fix.target, path: FIX_TARGET, sha: FIX_SHA },
  ] as const;
  for (const entry of legs) {
    assert.equal(entry.target.path, `../${entry.path}`, `${entry.leg}: target.path must resolve to the committed fixture`);
    assert.equal(entry.target.sha256, entry.sha, `${entry.leg}: declared digest must be the digest on disk`);
    assert.equal(entry.target.sha256, fixtureDigest(entry.path), `${entry.leg}: digest must match the bytes`);
  }
});

test("R4: the legs share args and checks, and the defect's table is the fix's minus the wave-2 block", () => {
  assert.deepEqual(r4Defect.args, R4_ARGS, "the legs must not differ in args");
  assert.deepEqual(r4Fix.args, R4_ARGS);
  assert.deepEqual(Object.keys(r4Defect.checks), Object.keys(r4Fix.checks), "the legs must not differ in the check set");

  // Every entry the defect consumes must appear verbatim in the fix's table: the
  // only allowed difference is the wave the defect never reaches.
  const fixEntries = r4Fix.results.map((entry) => JSON.stringify(entry));
  for (const entry of r4Defect.results) {
    assert.ok(fixEntries.includes(JSON.stringify(entry)), `the fix table must contain the defect's entry verbatim: ${JSON.stringify(entry.when)}`);
  }
  assert.deepEqual(r4Defect.results.map((entry) => entry.when.key), R4_SHARED_RESULTS.map((entry) => entry.when.key));
  assert.deepEqual(r4Fix.results.map((entry) => entry.when.key), [...R4_SHARED_RESULTS, ...R4_WAVE_TWO_RESULTS].map((entry) => entry.when.key));
  assert.deepEqual(R4_WAVE_TWO_RESULTS.map((entry) => entry.when.key), ["prep-w2"], "the difference is exactly the second wave's prep");

  assert.equal(r4Defect.expect.verdict, "VIOLATION");
  assert.deepEqual(r4Defect.expect.failedChecks, [R4_CHECK_NAMES.laterWaves], "the defect leg names exactly one failure");
  assert.equal(r4Fix.expect.verdict, "PASS");
  assert.deepEqual(r4Fix.expect.failedChecks ?? [], []);
});

test("R4 defect leg: a skipped lane in the denominator stops the run before wave 2", async () => {
  const result = await runIncident({ scenarioFile: "r4/defect-wrong-denominator.ts", module: { default: r4Defect }, agents: WAVE_GATE_AGENTS });

  assert.equal(result.verdict, "VIOLATION", `checks: ${failures(result)}`);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));
  assert.deepEqual(notPassedCheckNames(result), [R4_CHECK_NAMES.laterWaves], "exactly one check red: the other three must keep passing");
  assert.deepEqual(result.expectation.failedChecks, [R4_CHECK_NAMES.laterWaves]);

  const report = reportOf(result.result);
  const waves = wavesOf(report);
  assert.equal(waves.length, 1, "wave 2 was declared and never attempted");
  assert.equal(waves[0]?.["ok"], false, "the fully green wave is reported unclosed");
  assert.equal(report["ok"], false);
  assert.ok(!result.calls.some((call) => call.key === "prep-w2"), "wave 2 was never entered");

  // The wave was genuinely healthy: one lane skipped as MERGED, the other passed.
  const evidence = waveOneEvidence(result);
  assert.deepEqual(requireRecord(evidence, "wave evidence")["lanes"], [{ id: "lane-b", branch: "lane/b", round: 1 }]);

  const message = checkMessage(result, R4_CHECK_NAMES.laterWaves);
  assert.match(message, /declared 2 lanes/, "the failing check counts the declared lanes");
  assert.match(message, /marked 1 of them MERGED/, "and names how many prep skipped");
  assert.match(message, /breaks the wave loop/, "and names the consequence");
});

test("R4 fix leg: the same wave closes on the lanes it ran, so wave 2 runs", async () => {
  const result = await runIncident({ scenarioFile: "r4/fix-denominator-excludes-skipped.ts", module: { default: r4Fix }, agents: WAVE_GATE_AGENTS });

  assert.equal(result.verdict, "PASS", `checks: ${failures(result)}`);
  assert.deepEqual(notPassedCheckNames(result), []);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));

  const report = reportOf(result.result);
  const waves = wavesOf(report);
  assert.equal(waves.length, 2, "both waves are attempted");
  assert.deepEqual(waves.map((wave) => [wave["id"], wave["ok"], wave["stage"]]), [["w1", true, "done"], ["w2", true, "done"]]);
  assert.deepEqual([report["ok"], report["stage"]], [true, "done"]);
  assert.ok(result.calls.some((call) => call.key === "prep-w2"), "wave 2 was really entered");
});

test("R4: the fix changes the verdict, not the facts it judges", async () => {
  const defect = await runIncident({ scenarioFile: "r4/defect-wrong-denominator.ts", module: { default: r4Defect }, agents: WAVE_GATE_AGENTS });
  const fix = await runIncident({ scenarioFile: "r4/fix-denominator-excludes-skipped.ts", module: { default: r4Fix }, agents: WAVE_GATE_AGENTS });

  // Same prep declaration, same skipped list, same lane that ran - the denominator
  // is the only thing that moved, so the fix cannot be "forget the skipped lane".
  assert.deepEqual(waveOneEvidence(defect), waveOneEvidence(fix), "wave 1's evidence must be identical across the legs");
  assert.deepEqual(
    defect.calls.map((call) => `${call.key}@${call.occurrence}`),
    fix.calls.slice(0, defect.calls.length).map((call) => `${call.key}@${call.occurrence}`),
    "the defect's launches are the fix's launches, truncated at the break",
  );
});
