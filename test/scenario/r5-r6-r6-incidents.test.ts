import test from "node:test";
import assert from "node:assert/strict";
import sameCwdOverlap from "../../scenarios/r6/same-cwd-overlap.ts";
import differentCwd from "../../scenarios/r6/different-cwd.ts";
import serialSameCwd from "../../scenarios/r6/serial-same-cwd.ts";
import readOnlyOverlap from "../../scenarios/r6/read-only-overlap.ts";
import {
  R6_CHECK_NAMES,
  R6_DECLARATION,
  R6_READ_ONLY_DECLARATION,
  R6_SHARED_PATH,
  R6_WORKTREE_ROOT,
  r6Checks,
  r6Definition,
  type R6Declaration,
} from "../../scenarios/r6/definition.ts";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import type { ScenarioRunResult } from "../../src/scenario/index.ts";
import { before, launch, overlaps, sameCwd } from "../../src/checks/predicates.ts";
import { checkMessage, notPassedCheckNames, runLeg, targetDigest } from "./r5-r6-harness.ts";

/**
 * R6 evidence (lane B5, pi-workflow-simulator#22 item 2).
 *
 * One declaration shape, four legs. The declaration names every participant, its
 * role and the paths it may write; the write interval is the launch lifetime the
 * kernel traced. A conflict is same-cwd + shared path + overlapping interval, and
 * only declared writers/mergers are candidates - never an agent or key name.
 *
 * The control legs each isolate one half of that conjunction, so a green run can be
 * explained by the axis under test and nothing else.
 */

type Leg = ScenarioDefinition;

const CONCURRENT_TARGET = "r6/targets/concurrent-writers.js";
const SERIAL_TARGET = "r6/targets/serial-writers.js";

interface LegSpec {
  readonly file: string;
  readonly module: Leg;
  readonly target: string;
  /** The declaration the leg was built from: the single source of write permission. */
  readonly declaration: readonly R6Declaration[];
}

const LEGS: Readonly<Record<"sameCwd" | "differentCwd" | "serial" | "readOnly", LegSpec>> = {
  sameCwd: { file: "r6/same-cwd-overlap.ts", module: sameCwdOverlap, target: CONCURRENT_TARGET, declaration: R6_DECLARATION },
  differentCwd: { file: "r6/different-cwd.ts", module: differentCwd, target: CONCURRENT_TARGET, declaration: R6_DECLARATION },
  serial: { file: "r6/serial-same-cwd.ts", module: serialSameCwd, target: SERIAL_TARGET, declaration: R6_DECLARATION },
  readOnly: { file: "r6/read-only-overlap.ts", module: readOnlyOverlap, target: CONCURRENT_TARGET, declaration: R6_READ_ONLY_DECLARATION },
};

function run(spec: LegSpec, module: Leg = spec.module): Promise<ScenarioRunResult> {
  return runLeg({ scenarioFile: spec.file, module: { default: module } });
}

function callOf(result: ScenarioRunResult, key: string) {
  const call = launch(result.calls, { key });
  assert.ok(call !== undefined, `no actual launch for '${key}'`);
  return call;
}

test("every R6 leg declares the digest of the target bytes it will simulate", () => {
  for (const spec of Object.values(LEGS)) {
    assert.equal(spec.module.target.path, `targets/${spec.target.split("/").pop()}`, `${spec.file}: target.path must resolve inside scenarios/r6`);
    assert.equal(spec.module.target.sha256, targetDigest(spec.target), `${spec.file}: declared digest must be the digest on disk`);
  }
});

test("the declaration, args, results and controls are one fact set, not four copies", () => {
  for (const spec of Object.values(LEGS)) {
    const session = spec.module.args["session"] as { readonly participants: readonly { key: string }[]; readonly cwds: Record<string, string> };
    const declaredKeys = spec.declaration.map((entry) => entry.key);
    assert.deepEqual(session.participants.map((entry) => entry.key), declaredKeys, `${spec.file}: args must launch exactly the declared participants`);
    assert.deepEqual(spec.module.results.map((entry) => entry.when.key), declaredKeys, `${spec.file}: the table must describe exactly the declared participants`);
    assert.deepEqual(Object.keys(session.cwds).sort(), [...declaredKeys].sort(), `${spec.file}: every declared key needs a cwd`);
    assert.deepEqual(Object.keys(spec.module.checks), [R6_CHECK_NAMES.declarationCoversLaunches, R6_CHECK_NAMES.noOverlappingWrites]);
  }
  // The declaration is what carries the names the design refuses to infer from:
  // a reviewer and a merger are both declared writers here.
  assert.equal(R6_DECLARATION.find((entry) => entry.key === "lane-b")?.role, "writer");
  assert.equal(R6_DECLARATION.find((entry) => entry.key === "lane-b")?.agent, "reviewer");
  assert.equal(R6_DECLARATION.find((entry) => entry.key === "integrate-merge")?.role, "merger");
  assert.deepEqual(R6_DECLARATION.find((entry) => entry.key === "lane-b")?.writes, [R6_SHARED_PATH]);
  assert.equal(R6_READ_ONLY_DECLARATION.find((entry) => entry.key === "probe")?.role, "reader");
  assert.deepEqual(R6_READ_ONLY_DECLARATION.find((entry) => entry.key === "probe")?.writes, []);
});

test("R6 negative control: same cwd + shared write path + overlapping intervals reds exactly one check", async () => {
  const spec = LEGS.sameCwd;
  const result = await run(spec);

  assert.equal(result.verdict, "VIOLATION", JSON.stringify(result.checks));
  assert.deepEqual(notPassedCheckNames(result), [R6_CHECK_NAMES.noOverlappingWrites]);
  assert.equal(result.expectation.matched, true, JSON.stringify(result.expectation));
  assert.deepEqual(result.faults, [], "the workflow ran normally: the conflict is a scenario finding, not a runner fault");
  assert.equal(result.execution.outcome, "completed");

  // Premise: the three launches really did overlap in one worktree, so the red was
  // reachable. Without this the incident under test would not have happened.
  const [laneA, laneB, merge] = ["lane-a", "lane-b", "integrate-merge"].map((key) => callOf(result, key));
  assert.ok(laneA !== undefined && laneB !== undefined && merge !== undefined);
  assert.ok(overlaps(laneB, merge) && overlaps(laneA, laneB), "all lanes were open at the same time");
  assert.ok(sameCwd(laneB, merge), "the guilty pair worked in the same worktree");

  const message = checkMessage(result, R6_CHECK_NAMES.noOverlappingWrites);
  assert.match(message, /lane-b/u, "the failing check names the first writer");
  assert.match(message, /integrate-merge/u, "the failing check names the second writer");
  assert.match(message, new RegExp(R6_SHARED_PATH.replaceAll(".", "\\."), "u"), "and the path they share");
  assert.match(message, /overlapping intervals/u, "and that the intervals overlap");
  assert.ok(!message.includes("lane-a"), "a writer on an unrelated path must not be named as a conflict");
});

test("R6 control: overlapping writers in different cwds are not a conflict", async () => {
  const result = await run(LEGS.differentCwd);

  assert.equal(result.verdict, "PASS", JSON.stringify(result.checks));
  assert.deepEqual(notPassedCheckNames(result), []);
  assert.equal(result.expectation.matched, true);

  // Premise: the same shared write path and the same overlap as the red leg; only
  // the declared cwd differs, so cwd is what the check is keyed on.
  const laneB = callOf(result, "lane-b");
  const merge = callOf(result, "integrate-merge");
  assert.equal(overlaps(laneB, merge), true, "the intervals still overlap");
  assert.equal(sameCwd(laneB, merge), false, "but the launches declared different worktrees");
  assert.equal(String(laneB.params["cwd"]).startsWith(R6_WORKTREE_ROOT), true);
});

test("R6 control: the same cwd and write path are legal when the lanes serialize", async () => {
  const result = await run(LEGS.serial);

  assert.equal(result.verdict, "PASS", JSON.stringify(result.checks));
  assert.deepEqual(notPassedCheckNames(result), []);

  // Premise: same worktree and same write path, but each lane opens after the
  // previous settled, so the write intervals cannot intersect.
  const laneA = callOf(result, "lane-a");
  const laneB = callOf(result, "lane-b");
  const merge = callOf(result, "integrate-merge");
  assert.ok(sameCwd(laneA, laneB) && sameCwd(laneB, merge), "all three share one worktree");
  assert.ok(before(laneA, laneB) && before(laneB, merge), "and each opens after the previous settles");
  assert.equal(overlaps(laneA, laneB), false);
});

test("R6 control: a worker-named participant declared read-only is never a writer", async () => {
  const result = await run(LEGS.readOnly);

  assert.equal(result.verdict, "PASS", JSON.stringify(result.checks));
  assert.deepEqual(notPassedCheckNames(result), []);
  assert.equal(result.expectation.matched, true);

  // Premise: the probe is the *same agent name* a writer would use, overlaps the
  // writer in the same worktree, and is read-only only because the declaration says
  // so. Nothing in the check may read the name.
  const laneA = callOf(result, "lane-a");
  const probe = callOf(result, "probe");
  assert.equal(probe.params["agent"], "worker");
  assert.equal(overlaps(laneA, probe), true);
  assert.equal(sameCwd(laneA, probe), true);
  assert.deepEqual(R6_READ_ONLY_DECLARATION.find((entry) => entry.key === "probe")?.writes, []);
});

/**
 * The declaration is load-bearing, proved by construction: the same target, args,
 * table, controls and cwds, with one role flipped to `reader` and its write set
 * emptied. The overlap is still there; the conflict must be gone.
 */
test("R6: a declaration naming a participant the run never launched is red on the coverage check alone", async () => {
  const spec = LEGS.differentCwd;
  const phantom = {
    ...spec.module,
    checks: r6Checks([...spec.declaration, { key: "phantom", role: "reader" as const, agent: "worker", writes: [] }]),
    expect: { verdict: "VIOLATION", failedChecks: [R6_CHECK_NAMES.declarationCoversLaunches] },
  };
  const result = await runLeg({ scenarioFile: spec.file, module: { default: phantom } });

  assert.equal(result.verdict, "VIOLATION", JSON.stringify(result.checks));
  assert.deepEqual(notPassedCheckNames(result), [R6_CHECK_NAMES.declarationCoversLaunches], "the conflict check stays green: this leg has no overlap");
  assert.match(checkMessage(result, R6_CHECK_NAMES.declarationCoversLaunches), /phantom/u, "the failing check names the phantom participant");
});

test("R6: flipping one declared role to reader turns the same overlap green", async () => {
  const spec = LEGS.sameCwd;
  const session = spec.module.args["session"] as { readonly cwds: Readonly<Record<string, string>> };
  const mutated = r6Definition({
    target: spec.module.target,
    cwds: session.cwds,
    declaration: spec.declaration.map((entry) =>
      entry.key === "lane-b" ? { ...entry, role: "reader" as const, writes: [] } : entry,
    ),
    serial: false,
    expect: { verdict: "PASS", failedChecks: [] },
  });
  const result = await run(spec, mutated);

  assert.equal(result.verdict, "PASS", JSON.stringify(result.checks));
  assert.deepEqual(notPassedCheckNames(result), []);
  // Same launches, same agents, same intervals: only the declaration changed.
  assert.deepEqual(
    result.calls.map((call) => [call.key, call.params["agent"], call.openedAt, call.settledAt]),
    (await run(spec)).calls.map((call) => [call.key, call.params["agent"], call.openedAt, call.settledAt]),
  );
});
