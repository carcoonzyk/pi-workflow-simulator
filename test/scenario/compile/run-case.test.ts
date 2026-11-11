import test from "node:test";
import assert from "node:assert/strict";
import { DRAFT_PACK, DRAFT_SINGLE, countCheck, makeCompileFixture, passCheck } from "./fixtures.ts";
import { issueCodes, ranOf, refusedOf, runInvalidOf, runUsageOf } from "./outcomes.ts";

test("a single draft scenario runs through the existing pipeline", async () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(DRAFT_SINGLE, fixture.single());
    const ran = ranOf(await fixture.run(DRAFT_SINGLE));
    assert.equal(ran.cwdSource, "caller");
    assert.equal(ran.cwd, fixture.cwd);
    assert.equal(ran.run.verdict, "PASS");
    assert.deepEqual(
      ran.run.checks.map((check) => [check.name, check.status]),
      [["verdict-is-pass", "passed"]],
    );
    assert.equal(ran.run.expectation.matched, true);
    assert.equal(ran.run.scenario.path, fixture.pathOf(DRAFT_SINGLE), "the run quotes the same realpath the compile read");
    assert.equal(ran.run.scenario.contractVersion, 1, "ScenarioDefinition stays the v1 runtime shape");
  } finally {
    fixture.dispose();
  }
});

test("two cases of one pack run independently: verdict and failedChecks never cross", async () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(
      DRAFT_PACK,
      fixture.pack([
        fixture.packCase("passing", { checks: [passCheck()] }),
        fixture.packCase("failing", {
          results: [{ when: { key: "a" }, return: { ok: true, output: "FAIL" } }],
          checks: [passCheck(), countCheck()],
          expect: { verdict: "VIOLATION", failedChecks: ["verdict-is-pass"] },
        }),
      ]),
    );

    const passing = ranOf(await fixture.run(DRAFT_PACK, { case: "passing" }));
    const failing = ranOf(await fixture.run(DRAFT_PACK, { case: "failing" }));

    assert.equal(passing.run.verdict, "PASS");
    assert.deepEqual(passing.run.checks.map((check) => check.name), ["verdict-is-pass"]);
    assert.deepEqual(passing.run.expectation.failedChecks, []);
    assert.equal(passing.run.expectation.matched, true);

    assert.equal(failing.run.verdict, "VIOLATION");
    assert.deepEqual(
      failing.run.checks.map((check) => [check.name, check.status]),
      [
        ["verdict-is-pass", "failed"],
        ["launch-once", "passed"],
      ],
      "each case runs only its own checks; nothing from case 'passing' leaks in",
    );
    assert.deepEqual(failing.run.expectation.failedChecks, ["verdict-is-pass"]);
    assert.equal(failing.run.expectation.matched, true);

    assert.equal(passing.scenario.identity.reference, "workflow-closeout/carrier-pack--passing");
    assert.equal(failing.scenario.identity.reference, "workflow-closeout/carrier-pack--failing");
  } finally {
    fixture.dispose();
  }
});

test("context.cwd is used when the caller gives none; the shell cwd is never the fallback", async () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(DRAFT_SINGLE, fixture.single({ context: { cwd: fixture.cwd } }));
    const ran = ranOf(await fixture.run(DRAFT_SINGLE, { cwd: "none" }));
    assert.equal(ran.cwdSource, "scenario");
    assert.equal(ran.cwd, fixture.cwd);
  } finally {
    fixture.dispose();
  }
});

test("no cwd at all is a named refusal, never the shell", async () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(DRAFT_SINGLE, fixture.single());
    const outcome = await fixture.run(DRAFT_SINGLE, { cwd: "none" });
    assert.deepEqual(issueCodes(runInvalidOf(outcome)), ["cwd-unresolvable"]);
    assert.equal("result" in outcome, false, "a refused cwd never produces a run");
  } finally {
    fixture.dispose();
  }
});

test("running a pack without a case is a usage error", async () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(DRAFT_PACK, fixture.pack([fixture.packCase("alpha"), fixture.packCase("beta")]));
    assert.equal(runUsageOf(await fixture.run(DRAFT_PACK)).code, "case-required");
  } finally {
    fixture.dispose();
  }
});

test("a wrong target digest is a preflight refusal, not a verdict", async () => {
  const fixture = makeCompileFixture();
  try {
    const document = fixture.single();
    document["target"] = { path: fixture.targetPath, sha256: "0".repeat(64) };
    fixture.write(DRAFT_SINGLE, document);
    const errors = refusedOf(await fixture.run(DRAFT_SINGLE));
    assert.deepEqual(errors.map((error) => error.kind), ["target"]);
    assert.match(errors[0]?.message ?? "", /digest mismatch/u);
  } finally {
    fixture.dispose();
  }
});

test("a result-table defect stays a run verdict, never a compile refusal", async () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(
      DRAFT_SINGLE,
      fixture.single({
        results: [
          { when: { key: "a" }, return: { ok: true, output: "PASS" } },
          { when: { key: "b" }, return: { ok: true, output: "B" } },
        ],
      }),
    );
    const ran = ranOf(await fixture.run(DRAFT_SINGLE));
    assert.equal(ran.run.verdict, "SIMULATION_ERROR");
    assert.deepEqual(ran.run.faults.map((fault) => fault.code), ["unconsumed-entry"]);
    assert.equal(ran.run.expectation.matched, false, "a SIMULATION_ERROR cannot match a PASS expectation");
  } finally {
    fixture.dispose();
  }
});

test("an invalid case never starts a run", async () => {
  const fixture = makeCompileFixture();
  try {
    fixture.write(
      DRAFT_PACK,
      fixture.pack([
        fixture.packCase("good"),
        fixture.packCase("broken", { checks: [{ name: "ghost", predicate: "output-contains" }] }),
      ]),
    );
    const outcome = await fixture.run(DRAFT_PACK, { case: "broken" });
    assert.deepEqual(issueCodes(runInvalidOf(outcome)), ["invalid-value"]);
    assert.equal("result" in outcome, false);
  } finally {
    fixture.dispose();
  }
});
