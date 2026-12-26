import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../../src/cli/index.ts";
import { validateScenario } from "../../src/cli/validate.ts";
import { runValidateCli } from "./cli-harness.ts";
import { validateValidationOutcome, type ValidationOutcome } from "../../src/report/v2/validation-outcome.ts";
import { validateReportV2 } from "../../src/report/v2/validate.ts";
import { catalogEvidence, makeV2Fixture, type V2Fixture } from "../report/v2-fixtures.ts";

/**
 * `validate` (delivery contract #45 sections 1-2; lane A4, ticket #53).
 *
 * The two properties that matter are negative ones: a valid answer must not be
 * mistakable for a simulation verdict, and an internal fault must not be
 * mistakable for an ordinary refusal. Both are asserted structurally - on the
 * fields the outcome does *not* have, and on the exit code - rather than by reading
 * the message.
 */
const DRAFT = "scenarios/drafts/incident/run-1/single.scenario.json";

function codes(outcome: ValidationOutcome): readonly string[] {
  return outcome.issues.map((issue) => issue.code);
}

function fixtureWithDraft(): V2Fixture {
  const fixture = makeV2Fixture();
  fixture.base.write(DRAFT, fixture.base.single());
  return fixture;
}

test("a valid scenario answers with the identity and nothing that looks like a verdict", () => {
  const fixture = fixtureWithDraft();
  try {
    const outcome = validateScenario({ scenarioPath: fixture.base.pathOf(DRAFT), cwd: fixture.base.cwd });
    assert.deepEqual(validateValidationOutcome(outcome), []);
    assert.equal(outcome.status, "valid");
    assert.equal(outcome.exitCode, 0);
    assert.deepEqual(outcome.issues, []);
    assert.ok(outcome.scenarioIdentity !== null);
    assert.equal(outcome.scenarioIdentity.reference, "workflow-closeout/single-case");
    for (const field of ["verdict", "expectationMatched", "artifacts", "outcomeCategory", "failedChecks", "calls"]) {
      assert.equal(Object.hasOwn(outcome, field), false, `a validation outcome must not carry ${field}`);
    }
    // And it really did not simulate: no artifacts directory was created.
    const artifacts = join(fixture.base.cwd, ".pi", "artifacts");
    assert.equal(existsSync(artifacts) && readdirSync(artifacts).length > 0, false, "validate never writes evidence");
  } finally {
    fixture.dispose();
  }
});

test("refused bytes are exit 2 with a located issue, never a verdict", () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.writeRaw(DRAFT, "{ not json");
    const outcome = validateScenario({ scenarioPath: fixture.base.pathOf(DRAFT), cwd: fixture.base.cwd });
    assert.equal(outcome.status, "invalid");
    assert.equal(outcome.exitCode, 2);
    assert.ok(codes(outcome).length >= 1);
    assert.ok(codes(outcome).every((code) => code === "malformed-json"), `expected only malformed-json, saw ${JSON.stringify(codes(outcome))}`);
    assert.equal(outcome.scenarioIdentity, null);
    assert.equal(outcome.issues[0]?.line, 1, "a syntax refusal names the line");
  } finally {
    fixture.dispose();
  }
});

test("an unknown predicate is refused by name", () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT, fixture.base.single({ checks: [{ name: "x", predicate: "no-such-predicate@1" }] }));
    const outcome = validateScenario({ scenarioPath: fixture.base.pathOf(DRAFT), cwd: fixture.base.cwd });
    assert.equal(outcome.exitCode, 2);
    assert.equal(outcome.status, "invalid");
    assert.ok(outcome.issues.some((issue) => issue.message.includes("no-such-predicate")), JSON.stringify(outcome.issues));
  } finally {
    fixture.dispose();
  }
});

test("the selector must be unambiguous", () => {
  const fixture = fixtureWithDraft();
  try {
    const both = validateScenario({ scenarioPath: fixture.base.pathOf(DRAFT), catalogId: "a/b", packageRoot: fixture.packageRoot });
    assert.equal(both.exitCode, 2);
    assert.deepEqual(codes(both), ["invalid-value"]);
    const neither = validateScenario({ packageRoot: fixture.packageRoot });
    assert.equal(neither.exitCode, 2);
    assert.deepEqual(codes(neither), ["missing-required"]);
    const relative = validateScenario({ scenarioPath: "scenarios/drafts/x/single.scenario.json", cwd: fixture.base.cwd });
    assert.deepEqual(codes(relative), ["invalid-path"], "a relative path is never resolved against the shell");
  } finally {
    fixture.dispose();
  }
});

test("the static preflight covers the target digest and the cwd", () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.write(DRAFT, fixture.base.single({ target: { path: fixture.base.targetPath, sha256: "0".repeat(64) } }));
    const digest = validateScenario({ scenarioPath: fixture.base.pathOf(DRAFT), cwd: fixture.base.cwd });
    assert.equal(digest.exitCode, 2);
    assert.equal(digest.issues[0]?.pointer, "/target/sha256");

    fixture.base.write(DRAFT, fixture.base.single());
    const noCwd = validateScenario({ scenarioPath: fixture.base.pathOf(DRAFT) });
    assert.equal(noCwd.exitCode, 2);
    assert.deepEqual(codes(noCwd), ["cwd-unresolvable"]);
  } finally {
    fixture.dispose();
  }
});

test("a catalogId validates through the index and refuses a stale entry", () => {
  const fixture = makeV2Fixture();
  try {
    const written = fixture.base.write("scenarios/catalog/workflow-closeout/one.scenario.json", { ...fixture.base.single(), ...catalogEvidence() });
    const reference = "workflow-closeout/single-case";
    fixture.writeIndex([{ reference, path: written.replace(`${fixture.packageRoot}/`, ""), sha256: sha256Of(written), case: "single-case" }]);
    const valid = validateScenario({ catalogId: reference, cwd: fixture.base.cwd, packageRoot: fixture.packageRoot });
    assert.equal(valid.status, "valid", JSON.stringify(valid.issues));
    assert.equal(valid.scenarioIdentity?.sourceKind, "catalog");

    // The index is discovery only: editing the bytes makes the entry stale, and the
    // *run-time* digest comparison refuses it.
    writeFileSync(written, `${JSON.stringify({ ...fixture.base.single(), ...catalogEvidence(), args: { wave: "W2" } }, null, 2)}\n`);
    const stale = validateScenario({ catalogId: reference, cwd: fixture.base.cwd, packageRoot: fixture.packageRoot });
    assert.equal(stale.exitCode, 2);
    assert.ok(stale.issues.some((issue) => issue.message.includes("stale")), JSON.stringify(stale.issues));

    const unknown = validateScenario({ catalogId: "a/b", cwd: fixture.base.cwd, packageRoot: fixture.packageRoot });
    assert.equal(unknown.exitCode, 2);
    assert.deepEqual(codes(unknown), ["invalid-value"]);
  } finally {
    fixture.dispose();
  }
});

test("a validator fault is exit 4 with no issues, never a located refusal", () => {
  const fixture = fixtureWithDraft();
  try {
    const outcome = validateScenario({ scenarioPath: fixture.base.pathOf(DRAFT), cwd: fixture.base.cwd }, () => {
      throw new Error("compiler exploded");
    });
    assert.equal(outcome.exitCode, 4);
    assert.equal(outcome.status, "invalid");
    assert.deepEqual(outcome.issues, [], "an internal fault has no true issue to report");
    assert.match(outcome.message, /compiler exploded/u);
    assert.deepEqual(validateValidationOutcome(outcome), []);
    assert.equal(validateReportV2(outcome).valid, false, "a validation outcome is never a report");
  } finally {
    fixture.dispose();
  }
});

test("the CLI renders the outcome and returns its exit code", async () => {
  const fixture = fixtureWithDraft();
  try {
    const written: string[] = [];
    const errors: string[] = [];
    const io = { write: (text: string) => written.push(text), writeError: (text: string) => errors.push(text) };
    const valid = await runValidateCli({ argv: ["validate", fixture.base.pathOf(DRAFT), "--cwd", fixture.base.cwd, "--json"], io });
    assert.equal(valid.exitCode, 0);
    const parsed = JSON.parse(written.join("")) as Record<string, unknown>;
    assert.equal(parsed["status"], "valid");
    assert.equal(Object.hasOwn(parsed, "verdict"), false);

    const refused = await runValidateCli({ argv: ["validate", fixture.base.pathOf(DRAFT)], io });
    assert.equal(refused.exitCode, 2, "no cwd is a named refusal");
    assert.ok(errors.join("").includes("cwd-unresolvable"));

    const help = await runValidateCli({ argv: ["--help"], io });
    assert.equal(help.exitCode, 0);
    assert.equal(help.outcome, null);
  } finally {
    fixture.dispose();
  }
});

test("the real argv entry routes validate with its own command token", async () => {
  // This case exists because the first version of the route sliced the command name
  // off before calling the shared parser, so the binary answered "unknown command
  // <scenario path>" while every in-process test passed. Only `main` can catch that.
  const fixture = fixtureWithDraft();
  try {
    assert.equal(await main(["validate", fixture.base.pathOf(DRAFT), "--cwd", fixture.base.cwd]), 0);
    assert.equal(await main(["validate", fixture.base.pathOf(DRAFT)]), 2, "no cwd is a named refusal, not a crash");
    assert.equal(await main(["validate"]), 2, "a missing selector is a usage error");
  } finally {
    fixture.dispose();
  }
});

function sha256Of(path: string): string {
  // A local digest helper keeps this test independent of the builder it is testing.
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
