import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { validateTool } from "./extension-harness.ts";
import { makeV2Fixture, catalogEvidence, type V2Fixture } from "../report/v2-fixtures.ts";

/**
 * `validate_workflow_scenario` (delivery contract #45 sections 1-2).
 *
 * The same three claims as the CLI validate tests, from the Codemode side: a valid
 * answer carries no verdict, a malformed call is the shared `usage-error` vocabulary,
 * and the structured payload matches its own schema field list.
 */
const DRAFT = "scenarios/drafts/incident/run-1/single.scenario.json";

function toolFor(fixture: V2Fixture) {
  return validateTool({ packageRoot: fixture.packageRoot });
}

function fixtureWithDraft(): V2Fixture {
  const fixture = makeV2Fixture();
  fixture.base.write(DRAFT, fixture.base.single());
  return fixture;
}

async function call(fixture: V2Fixture, params: unknown) {
  return toolFor(fixture).execute("call-1", params, undefined, undefined, undefined);
}

function bodyOf(result: { readonly structuredContent?: unknown }): Record<string, unknown> {
  assert.ok(result.structuredContent !== undefined);
  return result.structuredContent as Record<string, unknown>;
}

test("a valid scenario comes back with the identity and no verdict", async () => {
  const fixture = fixtureWithDraft();
  try {
    const result = await call(fixture, { scenario: fixture.base.pathOf(DRAFT), context: { cwd: fixture.base.cwd } });
    const body = bodyOf(result);
    assert.equal(body["status"], "valid");
    assert.equal(body["exitCode"], 0);
    assert.deepEqual(body["issues"], []);
    assert.equal((body["scenarioIdentity"] as Record<string, unknown>)["reference"], "workflow-closeout/single-case");
    for (const field of ["verdict", "expectationMatched", "artifacts", "outcomeCategory"]) {
      assert.equal(Object.hasOwn(body, field), false, `a validation payload must not carry ${field}`);
    }
    assert.equal(result.isError, false);
  } finally {
    fixture.dispose();
  }
});

test("the structured payload is exactly its declared field list", async () => {
  const fixture = fixtureWithDraft();
  try {
    const tool = toolFor(fixture);
    const schema = tool.outputSchema as { readonly required?: readonly string[]; readonly properties?: Record<string, unknown> };
    const body = bodyOf(await call(fixture, { scenario: fixture.base.pathOf(DRAFT), context: { cwd: fixture.base.cwd } }));
    assert.deepEqual(Object.keys(body).sort(), [...(schema.required ?? [])].sort());
    assert.deepEqual(Object.keys(body).sort(), Object.keys(schema.properties ?? {}).sort());
  } finally {
    fixture.dispose();
  }
});

test("a malformed call is the shared usage-error vocabulary", async () => {
  const fixture = fixtureWithDraft();
  try {
    for (const params of [undefined, {}, { scenario: "a", catalogId: "b/c" }, { catalogId: "" }, { case: "x" }]) {
      const result = await call(fixture, params);
      const body = bodyOf(result);
      assert.equal(body["status"], "invalid", JSON.stringify(params));
      assert.equal(body["exitCode"], 2, JSON.stringify(params));
      assert.equal(body["scenarioIdentity"], null, JSON.stringify(params));
      assert.equal(result.isError, true, JSON.stringify(params));
    }
  } finally {
    fixture.dispose();
  }
});

test("refused bytes are located, not summarised", async () => {
  const fixture = makeV2Fixture();
  try {
    fixture.base.writeRaw(DRAFT, "{ nope");
    const result = await call(fixture, { scenario: fixture.base.pathOf(DRAFT), context: { cwd: fixture.base.cwd } });
    const body = bodyOf(result);
    assert.equal(body["exitCode"], 2);
    const issues = body["issues"] as readonly { readonly code: string; readonly pointer: string }[];
    assert.ok(issues.length >= 1);
    assert.ok(issues.every((issue) => issue.code === "malformed-json"), JSON.stringify(issues));
    assert.equal(typeof issues[0]?.pointer, "string");
  } finally {
    fixture.dispose();
  }
});

test("a catalogId is validated through the index, and a stale entry is refused", async () => {
  const fixture = makeV2Fixture();
  try {
    const written = fixture.base.write("scenarios/catalog/workflow-closeout/one.scenario.json", { ...fixture.base.single(), ...catalogEvidence() });
    const sha = createHash("sha256").update(readFileSync(written)).digest("hex");
    fixture.writeIndex([{ reference: "workflow-closeout/single-case", path: relative(fixture.packageRoot, written), sha256: sha, case: "single-case" }]);
    const valid = await call(fixture, { catalogId: "workflow-closeout/single-case", context: { cwd: fixture.base.cwd } });
    assert.equal(bodyOf(valid)["status"], "valid", JSON.stringify(bodyOf(valid)["issues"]));
    assert.equal((bodyOf(valid)["scenarioIdentity"] as Record<string, unknown>)["sourceKind"], "catalog");

    writeFileSync(written, JSON.stringify({ ...fixture.base.single(), ...catalogEvidence(), args: { wave: "W2" } }, null, 2));
    const stale = await call(fixture, { catalogId: "workflow-closeout/single-case", context: { cwd: fixture.base.cwd } });
    assert.equal(bodyOf(stale)["exitCode"], 2);
    assert.equal(stale.isError, true);
  } finally {
    fixture.dispose();
  }
});

test("the registered definition is the production one", () => {
  // pi-workflow-simulator#95: the definition is what the extension *registers*, which is
  // the object a host receives - not a module-level constant beside it.
  const registered = validateTool();
  assert.equal(registered.name, "validate_workflow_scenario");
  // pi-workflow-simulator#108: deferred, like simulate_workflow - the drawer carries discovery.
  assert.equal(registered.exposure, "deferred");
  assert.deepEqual(registered.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
});
