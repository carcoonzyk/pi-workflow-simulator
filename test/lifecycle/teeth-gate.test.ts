import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { checkTeeth } from "../../src/lifecycle/index.ts";
import type { LifecycleRefusal, LifecycleResult, ScenarioLocator, TeethRerun, TeethRunner } from "../../src/lifecycle/types.ts";
import { FAILING_CHECK, makePromotionFixture, WITNESS_REFERENCE, type PromotionFixture } from "./support.ts";

/**
 * The teeth gate (contract #38 section 5; lifecycle #40 section 8; ticket #61).
 *
 * "提升门禁必须重跑 Scenario 并核对实际失败集合，不能只检查报告存在" - so the gate
 * reruns every declared control and compares the *actual* failed-check set, and a
 * rerun is a **read**: the scenario bytes are hashed before and after, because a
 * runner that rewrites the witness would destroy the evidence it just produced.
 */
const WITNESS_RELATIVE = "scenarios/catalog/workflow-closeout/witness-case.scenario.json";

function refusalOf(result: LifecycleResult<unknown>): LifecycleRefusal {
  assert.equal(result.ok, false, "the gate must refuse here");
  return result.ok ? (undefined as never) : result.refusal;
}

function rerunsOf(result: LifecycleResult<readonly TeethRerun[]>): readonly TeethRerun[] {
  assert.equal(result.ok, true, result.ok ? "" : `refused with ${result.refusal.code}: ${result.refusal.message}`);
  return result.ok ? result.value : (undefined as never);
}

function locatorFor(fixture: PromotionFixture, reference = WITNESS_REFERENCE): ScenarioLocator {
  return (asked) => (asked === reference ? { reference: asked, path: fixture.pathOf(WITNESS_RELATIVE), caseName: null } : null);
}

function teethDeclaring(failedChecks: readonly string[] = [FAILING_CHECK]): { controls: { kind: string; scenario: string; report: string; failedChecks: string[] }[] } {
  return {
    controls: [{ kind: "mutation", scenario: WITNESS_REFERENCE, report: "scenarios/catalog/workflow-closeout/teeth/witness.json", failedChecks: [...failedChecks] }],
  };
}

test("a rerun that reproduces exactly the declared failure set passes, and the witness bytes do not move", async () => {
  const fixture = makePromotionFixture();
  try {
    const witnessPath = fixture.pathOf(WITNESS_RELATIVE);
    const before = fixture.sha256Of(witnessPath);
    const result = await checkTeeth({
      teeth: [{ caseName: null, teeth: teethDeclaring() as never }],
      locate: locatorFor(fixture),
      run: fixture.runTeeth,
    });
    const reruns = rerunsOf(result);
    assert.equal(reruns.length, 1);
    assert.equal(reruns[0]?.reference, WITNESS_REFERENCE);
    assert.equal(reruns[0]?.verdict, "VIOLATION");
    assert.deepEqual([...(reruns[0]?.failedChecks ?? [])], [FAILING_CHECK]);
    assert.equal(reruns[0]?.sha256Before, before, "the witness digest before the rerun is the real one");
    assert.equal(reruns[0]?.sha256After, before, "a rerun is a read: the digest after must be identical");
    assert.equal(fixture.sha256Of(witnessPath), before, "the scene bytes did not move");
    assert.deepEqual(readFileSync(witnessPath), fixture.bytesOf(witnessPath), "the scene content is byte-identical");
  } finally {
    fixture.dispose();
  }
});

test("a rerun that fails a different set is refused, and the message names both sets", async () => {
  const fixture = makePromotionFixture();
  try {
    const result = await checkTeeth({
      teeth: [{ caseName: null, teeth: teethDeclaring([FAILING_CHECK, "launch-once"]) as never }],
      locate: locatorFor(fixture),
      run: fixture.runTeeth,
    });
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "teeth-mismatch");
    assert.match(refusal.message, /launch-once/u, "the declared-but-not-failed check is named");
    assert.match(refusal.message, /verdict-is-pass/u, "the actually failed check is named");
  } finally {
    fixture.dispose();
  }
});

test("a control that declares no failure cannot prove teeth", async () => {
  const fixture = makePromotionFixture();
  try {
    const result = await checkTeeth({
      teeth: [{ caseName: null, teeth: teethDeclaring([]) as never }],
      locate: locatorFor(fixture),
      run: fixture.runTeeth,
    });
    assert.equal(refusalOf(result).code, "teeth-invalid");
  } finally {
    fixture.dispose();
  }
});

test("a control that names the same check twice is refused instead of deduplicated", async () => {
  const fixture = makePromotionFixture();
  try {
    const result = await checkTeeth({
      teeth: [{ caseName: null, teeth: teethDeclaring([FAILING_CHECK, FAILING_CHECK]) as never }],
      locate: locatorFor(fixture),
      run: fixture.runTeeth,
    });
    assert.equal(refusalOf(result).code, "teeth-invalid");
  } finally {
    fixture.dispose();
  }
});

test("a control naming a scenario nobody publishes is refused", async () => {
  const fixture = makePromotionFixture();
  try {
    const result = await checkTeeth({
      teeth: [{ caseName: null, teeth: teethDeclaring() as never }],
      locate: () => null,
      run: fixture.runTeeth,
    });
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "teeth-scenario-missing");
    assert.match(refusal.message, new RegExp(WITNESS_REFERENCE, "u"));
  } finally {
    fixture.dispose();
  }
});

test("a runner that rewrites the scene during the rerun is refused as mutated evidence", async () => {
  const fixture = makePromotionFixture();
  try {
    const witnessPath = fixture.pathOf(WITNESS_RELATIVE);
    const original = readFileSync(witnessPath);
    const mutating: TeethRunner = async (target) => {
      const outcome = await fixture.runTeeth(target);
      writeFileSync(witnessPath, `${readFileSync(witnessPath, "utf8")}\n`);
      return outcome;
    };
    const result = await checkTeeth({
      teeth: [{ caseName: null, teeth: teethDeclaring() as never }],
      locate: locatorFor(fixture),
      run: mutating,
    });
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "teeth-source-mutated");
    assert.notDeepEqual(readFileSync(witnessPath), original, "the control really rewrote the witness");
  } finally {
    fixture.dispose();
  }
});

test("a runner that cannot start the scenario is a named refusal", async () => {
  const fixture = makePromotionFixture();
  try {
    const failing: TeethRunner = () => ({ ok: false, refusal: { code: "teeth-run-failed", message: "the target was refused", path: "" } });
    const result = await checkTeeth({
      teeth: [{ caseName: null, teeth: teethDeclaring() as never }],
      locate: locatorFor(fixture),
      run: failing,
    });
    const refusal = refusalOf(result);
    assert.equal(refusal.code, "teeth-run-failed");
    assert.match(refusal.message, /refused/u);
  } finally {
    fixture.dispose();
  }
});
